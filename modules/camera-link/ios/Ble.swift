import CoreBluetooth
import Foundation

private let serviceUuids = ["8000DD00-DD00-FFFF-FFFF-FFFFFFFFFFFF", "8000CC00-CC00-FFFF-FFFF-FFFFFFFFFFFF", "8000FF00-FF00-FFFF-FFFF-FFFFFFFFFFFF"].map { CBUUID(string: $0) }

private struct Pending {
  let token: UUID
  let finish: (Result<Any, Error>) -> Void
}

/// One long-lived central for the single paired camera. All CoreBluetooth work runs on `queue`.
final class Ble: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate, @unchecked Sendable {
  static let shared = Ble()

  private let queue = DispatchQueue(label: "de.rahns.umbra.ble")
  private var central: CBCentralManager!
  private var known: [UUID: CBPeripheral] = [:]
  private var pending: [String: [Pending]] = [:]
  private var chars: [String: CBCharacteristic] = [:]
  private var handlers: [String: (Data) -> Void] = [:]
  private var readyId: UUID?  // peripheral with discovered characteristics
  private var wanted: UUID?  // reconnect to this one when the link drops
  private var discovering = 0
  private var found: [UUID: [String: Any]] = [:]
  private var listeners: [(UUID, Bool) -> Void] = []

  override init() {
    super.init()
    central = CBCentralManager(delegate: self, queue: queue, options: [CBCentralManagerOptionRestoreIdentifierKey: "umbra.camera"])
  }

  /// Called on the BLE queue: (peripheral, ready) after discovery or on disconnect.
  func addListener(_ l: @escaping (UUID, Bool) -> Void) { queue.async { self.listeners.append(l) } }

  func isReady(_ id: UUID) -> Bool { queue.sync { readyId == id } }
  func has(_ c: String) -> Bool { queue.sync { chars[c] != nil } }
  func setHandler(_ c: String, _ h: ((Data) -> Void)?) { queue.async { self.handlers[c] = h } }

  // MARK: Pending operations

  private func complete(_ key: String, _ value: Any) { for p in pending[key] ?? [] { p.finish(.success(value)) } }
  private func fail(_ key: String, _ error: Error) { for p in pending[key] ?? [] { p.finish(.failure(error)) } }

  /// Registers `key`, runs `start` on the queue and waits for complete/fail or the timeout.
  private func op<T>(_ key: String, timeout: Double, _ start: @escaping () -> Void) async throws -> T {
    try await withCheckedThrowingContinuation { (c: CheckedContinuation<T, Error>) in
      queue.async {
        let token = UUID()
        var done = false
        let finish: (Result<Any, Error>) -> Void = { r in
          guard !done else { return }
          done = true
          self.pending[key]?.removeAll { $0.token == token }
          if self.pending[key]?.isEmpty == true { self.pending[key] = nil }
          switch r {
          case .success(let v): c.resume(returning: v as! T)
          case .failure(let e): c.resume(throwing: e)
          }
        }
        self.pending[key, default: []].append(Pending(token: token, finish: finish))
        self.queue.asyncAfter(deadline: .now() + timeout) { finish(.failure(BleError.timeout(key))) }
        start()
      }
    }
  }

  private func failAll(_ error: Error) {
    for p in pending.values.flatMap({ $0 }) { p.finish(.failure(error)) }
  }

  // MARK: State, scan, connect

  func powered() async throws {
    do {
      let s: CBManagerState = try await op("state", timeout: 5) {
        if self.central.state != .unknown && self.central.state != .resetting { self.complete("state", self.central.state) }
      }
      guard s == .poweredOn else { throw BleError.off }
    } catch BleError.timeout { throw BleError.off }
  }

  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    if central.state != .unknown && central.state != .resetting { complete("state", central.state) }
    if central.state == .poweredOn, let id = wanted { connect(id) }
  }

  func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
    for p in (dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral]) ?? [] {
      p.delegate = self
      known[p.identifier] = p
      wanted = p.identifier
      if p.state == .connected { beginDiscovery(p) }
    }
  }

  func scan(seconds: Double) async throws -> [[String: Any]] {
    try await powered()
    return await withCheckedContinuation { c in
      queue.async {
        self.found = [:]
        self.central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        self.queue.asyncAfter(deadline: .now() + seconds) {
          self.central.stopScan()
          c.resume(returning: self.found.values.sorted { ($0["rssi"] as? Int ?? 0) > ($1["rssi"] as? Int ?? 0) })
        }
      }
    }
  }

  func centralManager(_ central: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
    // Manufacturer data: company 0x012D (2D 01), device type 03 00 = camera, status groups [type][bitmap][unused] from offset 8.
    guard let md = advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data else { return }
    let b = [UInt8](md)
    guard b.count >= 4, b[0] == 0x2D, b[1] == 0x01, b[2] == 0x03, b[3] == 0x00 else { return }
    var pairing = false
    var i = 8
    while i + 1 < b.count {
      if b[i] == 0x22 { pairing = b[i + 1] & 0x40 != 0 }
      i += 3
    }
    known[p.identifier] = p
    found[p.identifier] = [
      "id": p.identifier.uuidString,
      "name": (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? p.name ?? "",
      "rssi": RSSI.intValue,
      "pairing": pairing,
    ]
  }

  private func peripheral(_ id: UUID) -> CBPeripheral? {
    if let p = known[id] { return p }
    guard let p = central.retrievePeripherals(withIdentifiers: [id]).first else { return nil }
    known[id] = p
    return p
  }

  private func connect(_ id: UUID) {
    guard central.state == .poweredOn, let p = peripheral(id) else { return }
    p.delegate = self
    switch p.state {
    case .disconnected:
      central.connect(p, options: [CBConnectPeripheralOptionEnableAutoReconnect: true])
    case .connected:
      if readyId != id && discovering == 0 { beginDiscovery(p) }
    default: break
    }
  }

  /// Fire and forget (Gps tick): start connecting, no waiting.
  func kick(_ id: UUID) {
    queue.async {
      self.wanted = id
      self.connect(id)
    }
  }

  /// Connects (if needed) and waits until the characteristics are discovered.
  func ready(_ id: UUID, timeout: Double = 20) async throws {
    try await powered()
    let _: Bool = try await op("ready", timeout: timeout) {
      if self.readyId == id {
        self.complete("ready", true)
        return
      }
      self.wanted = id
      self.connect(id)
    }
  }

  func forget() { queue.async { self.wanted = nil } }

  func name(_ id: UUID) -> String { queue.sync { known[id]?.name ?? "" } }

  func centralManager(_ central: CBCentralManager, didConnect p: CBPeripheral) {
    p.delegate = self
    beginDiscovery(p)
  }

  func centralManager(_ central: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
    fail("ready", error ?? BleError.disconnected)
    if wanted == p.identifier { connect(p.identifier) }
  }

  func centralManager(_ central: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, timestamp: CFAbsoluteTime, isReconnecting: Bool, error: Error?) {
    if readyId == p.identifier { readyId = nil }
    chars = [:]
    discovering = 0
    failAll(BleError.disconnected)
    listeners.forEach { $0(p.identifier, false) }
    if !isReconnecting && wanted == p.identifier { connect(p.identifier) }
  }

  // MARK: Discovery

  private func beginDiscovery(_ p: CBPeripheral) {
    readyId = nil
    chars = [:]
    discovering = 0
    p.discoverServices(serviceUuids)
  }

  func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
    if let error { return fail("ready", error) }
    let services = p.services ?? []
    discovering = services.count
    if services.isEmpty { discoveryDone(p) }
    services.forEach { p.discoverCharacteristics(nil, for: $0) }
  }

  func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
    if let error { return fail("ready", error) }
    for c in service.characteristics ?? [] { chars[c.uuid.uuidString.uppercased()] = c }
    discovering -= 1
    if discovering == 0 { discoveryDone(p) }
  }

  private func discoveryDone(_ p: CBPeripheral) {
    readyId = p.identifier
    complete("ready", true)
    listeners.forEach { $0(p.identifier, true) }
  }

  // MARK: Characteristic IO

  private var link: CBPeripheral? { readyId.flatMap { known[$0] } }

  private func missing(_ key: String, _ c: String) -> CBCharacteristic? {
    if let ch = chars[c], link != nil { return ch }
    fail(key, BleError.timeout("characteristic \(c) missing"))
    return nil
  }

  func read(_ c: String, timeout: Double = 10) async throws -> Data {
    try await op("r:" + c, timeout: timeout) {
      if let ch = self.missing("r:" + c, c) { self.link?.readValue(for: ch) }
    }
  }

  func write(_ c: String, _ data: Data, timeout: Double = 10) async throws {
    let _: Bool = try await op("w:" + c, timeout: timeout) {
      guard let ch = self.missing("w:" + c, c), let p = self.link else { return }
      if ch.properties.contains(.write) {
        p.writeValue(data, for: ch, type: .withResponse)
      } else {
        p.writeValue(data, for: ch, type: .withoutResponse)
        self.complete("w:" + c, true)
      }
    }
  }

  func notify(_ c: String, timeout: Double = 10) async throws {
    let _: Bool = try await op("n:" + c, timeout: timeout) {
      guard let ch = self.missing("n:" + c, c) else { return }
      if ch.isNotifying { self.complete("n:" + c, true) } else { self.link?.setNotifyValue(true, for: ch) }  // no callback when the state is unchanged
    }
  }

  func peripheral(_ p: CBPeripheral, didUpdateValueFor ch: CBCharacteristic, error: Error?) {
    let c = ch.uuid.uuidString.uppercased()
    if let error { return fail("r:" + c, error) }
    let v = ch.value ?? Data()
    complete("r:" + c, v)
    handlers[c]?(v)
  }

  func peripheral(_ p: CBPeripheral, didWriteValueFor ch: CBCharacteristic, error: Error?) {
    let c = "w:" + ch.uuid.uuidString.uppercased()
    if let error { fail(c, error) } else { complete(c, true) }
  }

  func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor ch: CBCharacteristic, error: Error?) {
    let c = "n:" + ch.uuid.uuidString.uppercased()
    if let error { fail(c, error) } else { complete(c, true) }
  }

  // MARK: Pairing and Wi-Fi bring-up

  /// ATT 5 / 15: not bonded yet (the iOS dialog is still up or was just accepted).
  static func needsPairing(_ e: Error) -> Bool {
    let ns = e as NSError
    return ns.domain == CBATTErrorDomain && (ns.code == 5 || ns.code == 15)
  }

  /// iOS has no pair API: touching a protected characteristic raises the system dialog.
  func pair(_ id: UUID) async throws -> String {
    let deadline = Date().addingTimeInterval(60)
    try await ready(id, timeout: 30)
    let gate = has("DD01") ? "DD01" : "FF02"
    while true {
      do {
        try await notify(gate, timeout: 60)
        return name(id)
      } catch let e {
        let retry = Ble.needsPairing(e) || { if case BleError.disconnected = e { return true }; if case BleError.timeout = e { return true }; return false }()
        guard retry else { throw e }
        guard Date() < deadline else { throw BleError.pairing("pairing was not confirmed") }
        try await Task.sleep(for: .seconds(1))
        try await ready(id, timeout: 30)
      }
    }
  }

  /// TLV records `[len u8][type u16][data...]`; type 1 carries Wi-Fi state and error.
  static func wifiState(_ d: Data) -> (state: Int, error: Int)? {
    let b = [UInt8](d)
    var i = 0
    while i + 4 < b.count {
      if b[i + 1] == 0x00 && b[i + 2] == 0x01 { return (Int(b[i + 3]), Int(b[i + 4])) }
      guard b[i] > 0 else { break }
      i += Int(b[i]) + 1
    }
    return nil
  }

  private static func ascii(_ d: Data, _ range: ClosedRange<Int>) -> String? {
    guard d.count > 3 else { return nil }
    let body = d.dropFirst(3)
    guard range.contains(body.count), body.allSatisfy({ $0 >= 0x20 && $0 < 0x7F }) else { return nil }
    return String(decoding: body, as: UTF8.self)
  }

  func startWifi(_ id: UUID) async throws -> (ssid: String, password: String) {
    let deadline = Date().addingTimeInterval(45)
    func left() throws -> Double {
      let s = deadline.timeIntervalSinceNow
      guard s > 0 else { throw BleError.timeout("camera Wi-Fi did not start in 45 s") }
      return s
    }
    try await ready(id, timeout: try left())
    try await notify("CC09", timeout: try left())
    _ = try await read("CC09", timeout: try left())
    try await write("CC08", Data([0x01]), timeout: try left())
    while true {
      let s = Ble.wifiState(try await read("CC09", timeout: try left()))
      if let s {
        if s.state == 2 { break }
        if s.state == 0 && (2...5).contains(s.error) { throw BleError.wifiStart("camera refused to start Wi-Fi (error \(s.error))") }
      }
      try await Task.sleep(for: .milliseconds(500))
      _ = try left()
    }
    while true {
      let ssid = Ble.ascii(try await read("CC06", timeout: try left()), 1...32)
      let pass = Ble.ascii(try await read("CC07", timeout: try left()), 8...63)
      if let ssid, let pass { return (ssid, pass) }
      try await Task.sleep(for: .milliseconds(500))
      _ = try left()
    }
  }
}
