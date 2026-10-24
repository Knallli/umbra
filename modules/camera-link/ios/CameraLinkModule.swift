import CryptoKit
import ExpoModulesCore

struct TransportValue: Record {
  @Field var kind: String = ""
  @Field var user: String?
  @Field var password: String?
  @Field var fingerprint: String?
  @Field var guid: String?
}

struct ScanResult: Record {
  @Field var host: String = ""
  @Field var ssh: Bool = false
  @Field var plain: Bool = false
}

private let defaultChunkSize = 4 * 1024 * 1024

private func normalize(_ fp: String) -> String {
  var s = fp.filter { !$0.isWhitespace }
  if s.hasPrefix("SHA256:") { s.removeFirst(7) }
  while s.hasSuffix("=") { s.removeLast() }
  return s
}

private func guidBytes(_ hex: String) throws -> Data {
  guard hex.count == 32 else { throw CameraError.initFailed("GUID must be 32 hex characters") }
  var out = Data()
  var i = hex.startIndex
  while i < hex.endIndex {
    let j = hex.index(i, offsetBy: 2)
    guard let b = UInt8(hex[i..<j], radix: 16) else { throw CameraError.initFailed("GUID must be hex") }
    out.append(b)
    i = j
  }
  return out
}

public class CameraLinkModule: Module {
  // libssh2 sessions are not thread-safe: every socket and libssh2 call runs on this one queue.
  private let queue = DispatchQueue(label: "de.rahns.umbra.camera-link")
  private let cancel = CancelFlag()
  private let lock = NSLock()
  private var inflight = 0
  private var client: PtpIpClient?  // link queue only
  private var ssh: SshSession?  // link queue only
  private var pumpTimer: DispatchSourceTimer?  // link queue only

  public func definition() -> ModuleDefinition {
    Name("CameraLink")

    Events("onEvent", "onProgress", "onDisconnect", "onBle", "onGps")

    OnCreate {
      Ble.shared.addListener { [weak self] id, up in self?.sendEvent("onBle", ["id": id.uuidString, "connected": up]) }
      Gps.shared.onStatus = { [weak self] e in self?.sendEvent("onGps", e) }
      Gps.shared.resume()
    }

    AsyncFunction("scan") { () async -> [ScanResult] in
      await withCheckedContinuation { cont in
        DispatchQueue.global().async {
          cont.resume(returning: Scanner.scan().map { hit in
            let r = ScanResult()
            r.host = hit.host
            r.ssh = hit.ssh
            r.plain = hit.plain
            return r
          })
        }
      }
    }

    AsyncFunction("hostKey") { (host: String) async throws -> String in
      try await self.run { try self.fetchHostKey(host) }
    }

    AsyncFunction("connect") { (host: String, t: TransportValue, friendlyName: String) async throws in
      try await self.run { try self.connect(host, t, friendlyName) }
    }

    AsyncFunction("transaction") { (op: Int, params: [Int], dataOut: Data?) async throws -> [String: Any] in
      try await self.run {
        guard let c = self.client else { throw CameraError.io("not connected") }
        let r = try self.guarded { try c.transaction(op: UInt16(truncatingIfNeeded: op), params: params.map { UInt32(truncatingIfNeeded: $0) }, dataOut: dataOut) }
        return ["code": Int(r.code), "params": r.params.map { Int($0) }, "data": r.data]
      }
    }

    AsyncFunction("download") { (contentId: Int, fileRef: Int, size: Int, destUri: String, chunkSize: Int?) async throws -> Int in
      try await self.run { try self.download(contentId, fileRef, size, destUri, chunkSize) }
    }

    AsyncFunction("bleScan") { (seconds: Double) async throws -> [[String: Any]] in
      try await Self.ble { try await Ble.shared.scan(seconds: seconds) }
    }

    AsyncFunction("blePair") { (id: String) async throws -> [String: Any] in
      try await Self.ble {
        let uuid = try Self.uuid(id)
        let name = try await Ble.shared.pair(uuid)
        return ["id": id, "name": name]
      }
    }

    AsyncFunction("startCameraWifi") { (id: String) async throws -> [String: Any] in
      try await Self.ble {
        let r = try await Ble.shared.startWifi(try Self.uuid(id))
        return ["ssid": r.ssid, "password": r.password]
      }
    }

    AsyncFunction("joinCameraWifi") { (ssid: String, password: String) async throws -> String in
      try await Self.ble { try await Hotspot.join(ssid: ssid, password: password) }
    }

    AsyncFunction("leaveCameraWifi") { (ssid: String) in
      Hotspot.leave(ssid: ssid)
    }

    AsyncFunction("gpsStart") { (id: String) async throws in
      Gps.shared.start(try Self.uuid(id))
    }

    AsyncFunction("gpsStop") { () async in
      await Gps.shared.stop()
    }

    AsyncFunction("gpsStatus") { () -> [String: Any] in
      Gps.shared.status()
    }

    // Asks the system to connect to the camera whenever it is on, without waiting; `onBle` then reports it.
    AsyncFunction("bleWatch") { (id: String) async throws in
      Ble.shared.kick(try Self.uuid(id))
    }

    AsyncFunction("disconnect") { () async in
      // An in-flight operation is aborted; an idle link gets a polite CloseSession first.
      let busy = self.lock.withLock { self.inflight > 0 }
      if busy { self.cancel.set(true) }
      await withCheckedContinuation { cont in
        self.queue.async {
          self.cancel.set(false)
          if !busy, let c = self.client {
            _ = try? c.transaction(op: 0x1003, params: [])
          }
          self.teardown()
          cont.resume()
        }
      }
    }
  }

  private static func uuid(_ id: String) throws -> UUID {
    guard let u = UUID(uuidString: id) else { throw BleError.pairing("invalid peripheral id").exception }
    return u
  }

  /// Maps BleError to Expo exceptions.
  private static func ble<T>(_ work: () async throws -> T) async throws -> T {
    do { return try await work() } catch let e as BleError { throw e.exception }
  }

  /// Runs `work` on the link queue and maps CameraError to Expo exceptions.
  private func run<T>(_ work: @escaping () throws -> T) async throws -> T {
    lock.withLock { inflight += 1 }
    return try await withCheckedThrowingContinuation { cont in
      queue.async {
        defer { self.lock.withLock { self.inflight -= 1 } }
        do {
          cont.resume(returning: try work())
        } catch let e as CameraError {
          cont.resume(throwing: e.exception)
        } catch {
          cont.resume(throwing: error)
        }
      }
    }
  }

  /// A fatal error closes the link and tells JS (unless disconnect() caused it).
  private func guarded<T>(_ body: () throws -> T) throws -> T {
    do {
      return try body()
    } catch let e as CameraError where e.isFatal {
      let aborted = cancel.isSet
      teardown()
      if !aborted {
        sendEvent("onDisconnect", ["reason": e.exception.reason])
      }
      throw e
    }
  }

  private func teardown() {
    pumpTimer?.cancel()
    pumpTimer = nil
    client?.close()
    client = nil
    ssh?.close()
    ssh = nil
  }

  private func fetchHostKey(_ host: String) throws -> String {
    let session = try SshSession(host: host, cancel: cancel)
    defer { session.close() }
    guard let fp = session.fingerprint else { throw CameraError.io("no host key") }
    return fp
  }

  private func connect(_ host: String, _ t: TransportValue, _ friendlyName: String) throws {
    teardown()
    cancel.set(false)
    do {
      let command: ByteStream, event: ByteStream, guid: Data
      switch t.kind {
      case "ssh":
        let session = try SshSession(host: host, cancel: cancel)
        ssh = session
        let actual = session.fingerprint ?? ""
        guard !normalize(actual).isEmpty, normalize(actual) == normalize(t.fingerprint ?? "") else { throw CameraError.hostKey(actual: actual) }
        try session.authenticate(user: t.user ?? "", password: t.password ?? "", deadline: Deadline(seconds: 20, cancel: cancel))
        let channelDeadline = Deadline(seconds: 10, cancel: cancel)
        command = try session.openChannel(deadline: channelDeadline)
        event = try session.openChannel(deadline: channelDeadline)
        guid = Data((0..<16).map { _ in UInt8.random(in: 0...255) })
      case "plain":
        guid = try guidBytes(t.guid ?? "")
        let cmd = try SocketStream(host: host, port: 15740)
        do { event = try SocketStream(host: host, port: 15740) } catch {
          cmd.close()  // teardown cannot see it yet
          throw error
        }
        command = cmd
      default:
        throw CameraError.initFailed("unknown transport")
      }
      let c = PtpIpClient(command: command, event: event, cancel: cancel)
      client = c
      c.onEvent = { [weak self] code, params in
        self?.sendEvent("onEvent", ["code": Int(code), "params": params.map { Int($0) }])
      }
      try c.handshake(guid: guid, name: friendlyName)
      startPump()
    } catch {
      teardown()
      throw error
    }
  }

  private func startPump() {
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + 0.25, repeating: 0.25)
    timer.setEventHandler { [weak self] in
      guard let self, let c = self.client else { return }
      _ = try? self.guarded { try c.pump() }
    }
    timer.resume()
    pumpTimer = timer
  }

  private func download(_ contentId: Int, _ fileRef: Int, _ size: Int, _ destUri: String, _ chunkBytes: Int?) throws -> Int {
    let chunkSize = min(max(chunkBytes ?? defaultChunkSize, 4096), 32 << 20) // stay well under the 64 MiB packet limit
    guard let c = client else { throw CameraError.io("not connected") }
    let url = URL(string: destUri).flatMap { $0.isFileURL ? $0 : nil } ?? URL(fileURLWithPath: destUri)
    guard FileManager.default.createFile(atPath: url.path, contents: nil),
      let handle = try? FileHandle(forWritingTo: url) else { throw CameraError.io("cannot create destination") }
    defer { try? handle.close() }

    var written = 0
    while written < size {
      let chunk = min(chunkSize, size - written)
      let last = written + chunk >= size
      var got = 0
      let reply = try guarded {
        try c.transaction(
          op: 0x923D,
          params: [UInt32(truncatingIfNeeded: contentId), UInt32(truncatingIfNeeded: fileRef), UInt32(truncatingIfNeeded: written),
                   UInt32(truncatingIfNeeded: written >> 32), UInt32(chunk) | (last ? 1 << 31 : 0)],
          sink: { data in
            got += data.count
            if got > chunk { throw CameraError.io("camera sent more than requested") }
            do { try handle.write(contentsOf: data) } catch { throw CameraError.io("write failed") }
          })
      }
      guard reply.code == 0x2001 else { throw CameraError.ptp(reply.code) }
      guard got > 0 else { throw CameraError.io("camera sent no data") }
      written += got
      sendEvent("onProgress", ["written": written, "total": size])
    }
    return written
  }
}
