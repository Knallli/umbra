import CoreBluetooth
import CoreLocation
import ExpoModulesCore
import Foundation

/// DD11 location packet, docs/BLE.md §4. Pure, big-endian.
enum LocationPacket {
  static func build(lat: Double, lon: Double, utc: Date, stdOffsetMinutes: Int, dstMinutes: Int, withTimeZone tz: Bool) -> Data {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(identifier: "UTC")!
    let c = cal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: utc)
    var d = Data([0x00, tz ? 0x5D : 0x59, 0x08, 0x02, 0xFC, tz ? 0x03 : 0x00, 0x00, 0x00, 0x10, 0x10, 0x10])
    d += be32(Int32(clamping: Int((lat * 1e7).rounded())))
    d += be32(Int32(clamping: Int((lon * 1e7).rounded())))
    d += be16(Int16(clamping: c.year!)) + Data([c.month!, c.day!, c.hour!, c.minute!, c.second!].map { UInt8($0) })
    d += Data(count: 65)
    if tz { d += be16(Int16(clamping: stdOffsetMinutes)) + be16(Int16(clamping: dstMinutes)) }
    return d
  }

  /// CC13 time sync, 13 bytes, local time.
  static func timeSync(_ now: Date, tz: TimeZone) -> Data {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = tz
    let c = cal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: now)
    let dst = tz.daylightSavingTimeOffset(for: now)
    let std = (tz.secondsFromGMT(for: now) - Int(dst)) / 60
    return Data([0x0C, 0x00, 0x00]) + be16(Int16(c.year!)) + Data([c.month!, c.day!, c.hour!, c.minute!, c.second!].map { UInt8($0) })
      + Data([dst > 0 ? 1 : 0, UInt8(bitPattern: Int8(std / 60)), UInt8(abs(std) % 60)])
  }

  private static func be32(_ v: Int32) -> Data { withUnsafeBytes(of: v.bigEndian) { Data($0) } }
  private static func be16(_ v: Int16) -> Data { withUnsafeBytes(of: v.bigEndian) { Data($0) } }

  static func selfCheck() {
    let now = Date()
    assert(build(lat: 1, lon: 2, utc: now, stdOffsetMinutes: 60, dstMinutes: 60, withTimeZone: true).count == 95)
    assert(build(lat: 1, lon: 2, utc: now, stdOffsetMinutes: 0, dstMinutes: 0, withTimeZone: false).count == 91)
    assert(timeSync(now, tz: .current).count == 13)
  }
}

private let enabledKey = "umbra.gps.enabled"
private let idKey = "umbra.gps.id"

/// Native GPS push, no JS involved. Location runs only while the BLE link to the camera is up (camera on).
/// Accuracy is Best until a good fix arrives (or when the fix is older than 120 s), then 10 m with a 10 m distance
/// filter so the GPS idles between moves. DD11 goes out when the position moved 10 m, or every 30 s as keepalive.
final class Gps: NSObject, CLLocationManagerDelegate, @unchecked Sendable {
  static let shared = Gps()

  private let ble = Ble.shared
  private let lock = NSLock()
  private let gq = DispatchQueue(label: "de.rahns.umbra.gps")
  private var manager: CLLocationManager?  // main thread
  private var timer: DispatchSourceTimer?
  private var fix: CLLocation?
  private var lastSent: Date?
  private var lastSentFix: CLLocation?
  private var precise = true  // main thread: Best accuracy, no distance filter
  private var handshaken = false
  private var busy = false
  private var tzVariant = false
  private var cameraEnabled: Bool?
  var onStatus: (([String: Any]) -> Void)?

  private var defaults: UserDefaults { .standard }
  private var id: UUID? { defaults.string(forKey: idKey).flatMap(UUID.init) }
  var enabled: Bool { defaults.bool(forKey: enabledKey) && id != nil }

  override init() {
    super.init()
    #if DEBUG
    LocationPacket.selfCheck()
    #endif
    ble.addListener { [weak self] pid, up in
      guard let self, self.enabled, pid == self.id else { return }
      if up {
        self.linkUp()
      } else {
        self.lock.withLock { self.handshaken = false }
        self.linkDown()
        self.emit(connected: false)
      }
    }
  }

  static var permission: String {
    switch CLLocationManager().authorizationStatus {
    case .notDetermined: return "unknown"
    case .restricted, .denied: return "denied"
    case .authorizedWhenInUse: return "whenInUse"
    default: return "always"
    }
  }

  func status() -> [String: Any] {
    let (sent, cam) = lock.withLock { (lastSent, cameraEnabled) }
    return [
      "enabled": enabled,
      "connected": id.map { ble.isReady($0) } ?? false,
      "lastSentAt": sent.map { Int($0.timeIntervalSince1970 * 1000) } as Any? ?? NSNull(),
      "cameraEnabled": cam as Any? ?? NSNull(),
      "permission": Gps.permission,
    ]
  }

  private func emit(connected: Bool, error: String? = nil) {
    var e: [String: Any] = ["connected": connected]
    if let s = lock.withLock({ lastSent }) { e["lastSentAt"] = Int(s.timeIntervalSince1970 * 1000) }
    if let error { e["error"] = error }
    onStatus?(e)
  }

  // MARK: Lifecycle

  func start(_ id: UUID) {
    defaults.set(id.uuidString, forKey: idKey)
    defaults.set(true, forKey: enabledKey)
    resume()
  }

  /// Idempotent: also called on launch and after state restoration. Asks BLE to connect (the system waits for the
  /// camera at no cost); location starts when the link comes up.
  func resume() {
    guard enabled, let pid = id else { return }
    DispatchQueue.main.async {
      if self.manager == nil {
        let m = CLLocationManager()
        m.delegate = self
        m.desiredAccuracy = kCLLocationAccuracyBest
        m.activityType = .otherNavigation
        m.allowsBackgroundLocationUpdates = true
        m.pausesLocationUpdatesAutomatically = false
        m.showsBackgroundLocationIndicator = true
        self.precise = true
        self.manager = m
      }
      self.manager?.requestWhenInUseAuthorization()
      // Without "Always", iOS cannot start updates from the background: keep a cheap session alive from now on.
      if self.manager?.authorizationStatus != .authorizedAlways { self.holdLocation() }
    }
    ble.kick(pid)
    if ble.isReady(pid) { linkUp() }
  }

  private func linkUp() {
    lock.withLock {
      fix = nil  // drop coarse fixes from the idle session
      lastSentFix = nil
    }
    DispatchQueue.main.async {
      self.applyAccuracy(true)
      self.manager?.startUpdatingLocation()
    }
    gq.async {
      guard self.timer == nil else { return }
      let t = DispatchSource.makeTimerSource(queue: self.gq)
      t.schedule(deadline: .now(), repeating: 5)
      t.setEventHandler { [weak self] in self?.tick() }
      t.resume()
      self.timer = t
    }
  }

  private func linkDown() {
    gq.async {
      self.timer?.cancel()
      self.timer = nil
    }
    DispatchQueue.main.async {
      guard let m = self.manager else { return }
      if m.authorizationStatus == .authorizedAlways { m.stopUpdatingLocation() } else { self.holdLocation() }
    }
    lock.withLock {
      fix = nil
      lastSentFix = nil
    }
  }

  /// Main thread. Kilometer accuracy with a 500 m filter: almost free, and it keeps the background session alive
  /// so the link coming up while the app is in the background can switch to precise updates.
  private func holdLocation() {
    guard let m = manager else { return }
    precise = false
    m.desiredAccuracy = kCLLocationAccuracyKilometer
    m.distanceFilter = 500
    m.startUpdatingLocation()
  }

  /// Main thread. Best without filter until a good fix arrives, then 10 m with a 10 m filter.
  private func applyAccuracy(_ on: Bool) {
    guard let m = manager, precise != on else { return }
    precise = on
    m.desiredAccuracy = on ? kCLLocationAccuracyBest : kCLLocationAccuracyNearestTenMeters
    m.distanceFilter = on ? kCLDistanceFilterNone : 10
  }

  func stop() async {
    let pid = id
    defaults.set(false, forKey: enabledKey)
    gq.async {
      self.timer?.cancel()
      self.timer = nil
    }
    DispatchQueue.main.async {
      self.manager?.stopUpdatingLocation()
      self.manager = nil
    }
    await goodbye(pid)
    lock.withLock {
      fix = nil
      lastSentFix = nil
    }
  }

  private func goodbye(_ pid: UUID?) async {
    let was = lock.withLock { () -> Bool in defer { handshaken = false }; return handshaken }
    guard was, let pid, ble.isReady(pid) else { return }
    try? await ble.write("DD31", Data([0x00]))
    try? await ble.write("DD30", Data([0x00]))
    emit(connected: true)
  }

  func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
    if m.authorizationStatus == .authorizedWhenInUse { m.requestAlwaysAuthorization() }
  }

  func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    lock.withLock {
      for l in locations where l.horizontalAccuracy >= 0 {
        // Ignore a fix much worse than a still fresh current one.
        if let cur = fix, -cur.timestamp.timeIntervalSinceNow < 60, l.horizontalAccuracy > cur.horizontalAccuracy + 200 { continue }
        fix = l
      }
    }
    // a good fix: let the GPS idle until the next 10 m
    if precise, let l = locations.last, l.horizontalAccuracy >= 0, l.horizontalAccuracy <= 50 { applyAccuracy(false) }
  }

  // MARK: Link

  /// Every 5 s on gq while the link is up: handshake, or send when due.
  private func tick() {
    guard enabled, let pid = id else { return }
    guard ble.isReady(pid) else {
      lock.withLock { handshaken = false }
      return
    }
    let (shaken, running) = lock.withLock { (handshaken, busy) }
    guard !running else { return }
    lock.withLock { busy = true }
    Task {
      defer { lock.withLock { busy = false } }
      do {
        if !shaken { try await handshake() }
        try await send()
      } catch {
        lock.withLock { handshaken = false }
        emit(connected: ble.isReady(pid), error: "\(error)")
      }
    }
  }

  private func handshake() async throws {
    ble.setHandler("DD01") { [weak self] d in
      let b = [UInt8](d)
      guard let self, b.count >= 4, b[0] == 0x03, b[1] == 0x01 else { return }
      self.lock.withLock { self.cameraEnabled = b[3] == 1 }
    }
    if ble.has("DD01") { try await ble.notify("DD01") }
    var tz = false
    if ble.has("DD21") {
      let cfg = [UInt8](try await ble.read("DD21"))
      tz = cfg.count > 4 && cfg[4] & 0x02 != 0
    }
    if ble.has("DD30") { try await ble.write("DD30", Data([0x01])) }
    if ble.has("DD31") { try await ble.write("DD31", Data([0x01])) }
    if ble.has("CC13") { try await ble.write("CC13", LocationPacket.timeSync(Date(), tz: .current)) }
    lock.withLock {
      tzVariant = tz
      handshaken = true
    }
    emit(connected: true)
  }

  private func send() async throws {
    let (loc, tz, prev, last) = lock.withLock { (fix, tzVariant, lastSentFix, lastSent) }
    guard let loc else { return }
    // A still phone gets no new fix with the 10 m filter: keep re-sending the last one as keepalive up to 120 s.
    guard -loc.timestamp.timeIntervalSinceNow < 120 else {
      DispatchQueue.main.async { self.applyAccuracy(true) }  // stale: ask for a fresh, precise fix
      return
    }
    let moved = prev.map { loc.distance(from: $0) >= 10 } ?? true
    let due = last.map { -$0.timeIntervalSinceNow >= 30 } ?? true
    guard moved || due else { return }
    let zone = TimeZone.current
    let dst = zone.daylightSavingTimeOffset(for: loc.timestamp)
    let packet = LocationPacket.build(
      lat: loc.coordinate.latitude, lon: loc.coordinate.longitude, utc: loc.timestamp,
      stdOffsetMinutes: (zone.secondsFromGMT(for: loc.timestamp) - Int(dst)) / 60, dstMinutes: Int(dst) / 60, withTimeZone: tz)
    try await ble.write("DD11", packet)
    lock.withLock {
      lastSent = Date()
      lastSentFix = loc
    }
    emit(connected: true)
  }
}

/// Starts BLE (state restoration) and resumes GPS when the app is launched, with or without JS.
public class CameraLinkAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    _ = Ble.shared
    Gps.shared.resume()
    return true
  }
}
