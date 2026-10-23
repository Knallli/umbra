import Foundation

/// Set by disconnect() to abort whatever the link queue is doing.
final class CancelFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var value = false
  var isSet: Bool { lock.withLock { value } }
  func set(_ v: Bool) { lock.withLock { value = v } }
}

struct Deadline {
  let end: DispatchTime
  let cancel: CancelFlag

  init(seconds: Double, cancel: CancelFlag) {
    end = .now() + seconds
    self.cancel = cancel
  }

  func check() throws {
    if cancel.isSet { throw CameraError.io("cancelled") }
    if DispatchTime.now() >= end { throw CameraError.timeout }
  }

  /// Poll slice: short so cancel and buffered libssh2 data are noticed promptly.
  var sliceMs: Int32 {
    let left = Int64(end.uptimeNanoseconds) - Int64(DispatchTime.now().uptimeNanoseconds)
    return Int32(max(1, min(50, left / 1_000_000)))
  }
}

func waitFds(_ fds: [Int32], write: Bool = false, ms: Int32) {
  var p = fds.map { pollfd(fd: $0, events: Int16(write ? POLLOUT : POLLIN), revents: 0) }
  _ = poll(&p, nfds_t(p.count), ms)
}

/// Non-blocking IPv4 TCP connect. Returns a non-blocking fd.
func tcpConnect(host: String, port: UInt16, timeoutMs: Int32) throws -> Int32 {
  var addr = sockaddr_in()
  addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
  addr.sin_family = sa_family_t(AF_INET)
  addr.sin_port = port.bigEndian
  guard inet_pton(AF_INET, host, &addr.sin_addr) == 1 else { throw CameraError.io("invalid IPv4 address") }
  let fd = socket(AF_INET, SOCK_STREAM, 0)
  guard fd >= 0 else { throw CameraError.io("socket failed") }
  fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK)
  var one: Int32 = 1
  setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
  setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, socklen_t(MemoryLayout<Int32>.size))
  // The camera AP has no internet: pin the socket to Wi-Fi so it never goes out over cellular.
  var wifi = if_nametoindex("en0")
  if wifi != 0 { setsockopt(fd, IPPROTO_IP, IP_BOUND_IF, &wifi, socklen_t(MemoryLayout<UInt32>.size)) }
  let rc = withUnsafePointer(to: &addr) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
  }
  if rc != 0 {
    guard errno == EINPROGRESS else { close(fd); throw CameraError.io("connect failed") }
    var p = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
    guard poll(&p, 1, timeoutMs) > 0 else { close(fd); throw CameraError.timeout }
    var err: Int32 = 0
    var len = socklen_t(MemoryLayout<Int32>.size)
    getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &len)
    guard err == 0 else { close(fd); throw CameraError.io("connect failed") }
  }
  return fd
}

struct ScanHit {
  var host: String
  var ssh: Bool
  var plain: Bool
}

enum Scanner {
  /// Own IPv4 on the Wi-Fi interface (en0), host byte order.
  static func wifiAddress() -> UInt32? {
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0, let first = list else { return nil }
    defer { freeifaddrs(list) }
    for ifa in sequence(first: first, next: { $0.pointee.ifa_next }) {
      guard String(cString: ifa.pointee.ifa_name) == "en0", let sa = ifa.pointee.ifa_addr,
        sa.pointee.sa_family == sa_family_t(AF_INET) else { continue }
      return sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
    }
    return nil
  }

  static func scan() -> [ScanHit] {
    // ponytail: always a /24 around our address, the netmask is not consulted.
    guard let own = wifiAddress() else { return [] }
    let base = own & 0xFFFF_FF00
    let targets = (1...254).map { base | UInt32($0) }.filter { $0 != own }
    let lock = NSLock()
    var hits: [UInt32: ScanHit] = [:]
    let group = DispatchGroup()
    let workers = 64
    for w in 0..<workers {
      DispatchQueue.global().async(group: group) {
        for i in stride(from: w, to: targets.count, by: workers) {
          let ip = targets[i]
          var a = in_addr(s_addr: ip.bigEndian)
          var buf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
          inet_ntop(AF_INET, &a, &buf, socklen_t(INET_ADDRSTRLEN))
          let host = String(cString: buf)
          let ssh = open(host, 22), plain = open(host, 15740)
          if ssh || plain { lock.withLock { hits[ip] = ScanHit(host: host, ssh: ssh, plain: plain) } }
        }
      }
    }
    group.wait()
    return hits.keys.sorted().map { hits[$0]! }
  }

  private static func open(_ host: String, _ port: UInt16) -> Bool {
    guard let fd = try? tcpConnect(host: host, port: port, timeoutMs: 400) else { return false }
    close(fd)
    return true
  }
}
