import CLibSSH2
import CryptoKit
import Foundation

/// Non-blocking byte pipe: a plain socket or an SSH channel. All calls happen on the link queue.
protocol ByteStream: AnyObject {
  /// fds to poll for readability while waiting.
  var pollFds: [Int32] { get }
  /// Appends whatever is available to `buffer`. Returns false if nothing was available; throws on EOF/error.
  func read(into buffer: inout Data) throws -> Bool
  func write(_ data: Data, deadline: Deadline) throws
  func close()
}

private let readChunk = 64 * 1024

final class SocketStream: ByteStream {
  private let fd: Int32
  private var scratch = [UInt8](repeating: 0, count: readChunk)
  var pollFds: [Int32] { [fd] }

  init(host: String, port: UInt16) throws {
    fd = try tcpConnect(host: host, port: port, timeoutMs: 10_000)
  }

  func read(into buffer: inout Data) throws -> Bool {
    let n = recv(fd, &scratch, scratch.count, 0)
    if n > 0 {
      buffer.append(contentsOf: scratch[0..<n])
      return true
    }
    if n == 0 { throw CameraError.io("connection closed") }
    if errno == EAGAIN || errno == EINTR { return false }
    throw CameraError.io("recv failed")
  }

  func write(_ data: Data, deadline: Deadline) throws {
    var offset = 0
    while offset < data.count {
      try deadline.check()
      let n = data.withUnsafeBytes { send(fd, $0.baseAddress! + offset, data.count - offset, 0) }
      if n > 0 {
        offset += n
      } else if n < 0 && (errno == EAGAIN || errno == EINTR) {
        waitFds([fd], write: true, ms: deadline.sliceMs)
      } else {
        throw CameraError.io("send failed")
      }
    }
  }

  func close() { Darwin.close(fd) }
}

/// One libssh2 session over its own TCP socket. Not thread-safe: use from the link queue only.
final class SshSession {
  let fd: Int32
  private let session: OpaquePointer
  private var password = ""

  init(host: String, cancel: CancelFlag) throws {
    fd = try tcpConnect(host: host, port: 22, timeoutMs: 10_000)
    guard let s = libssh2_session_init_ex(nil, nil, nil, nil) else {
      Darwin.close(fd)
      throw CameraError.io("libssh2 init failed")
    }
    session = s
    libssh2_session_set_blocking(session, 0)
    do {
      let deadline = Deadline(seconds: 10, cancel: cancel)
      let rc = try retry(deadline) { libssh2_session_handshake(session, fd) }
      guard rc == 0 else { throw CameraError.io("SSH handshake failed") }
    } catch {
      close()
      throw error
    }
  }

  /// libssh2 non-blocking pattern: repeat while EAGAIN, waiting on the socket in the direction it wants.
  func retry(_ deadline: Deadline, _ body: () -> Int32) throws -> Int32 {
    while true {
      try deadline.check()
      let rc = body()
      if rc != LIBSSH2_ERROR_EAGAIN { return rc }
      wait(ms: deadline.sliceMs)
    }
  }

  func wait(ms: Int32) {
    let dir = libssh2_session_block_directions(session)
    var events: Int16 = 0
    if dir & LIBSSH2_SESSION_BLOCK_INBOUND != 0 { events |= Int16(POLLIN) }
    if dir & LIBSSH2_SESSION_BLOCK_OUTBOUND != 0 { events |= Int16(POLLOUT) }
    var p = pollfd(fd: fd, events: events == 0 ? Int16(POLLIN) : events, revents: 0)
    _ = poll(&p, 1, ms)
  }

  /// "SHA256:<unpadded base64>" of the host key blob, as ssh-keygen -lf prints it.
  var fingerprint: String? {
    var len = 0
    var type: Int32 = 0
    guard let key = libssh2_session_hostkey(session, &len, &type) else { return nil }
    let digest = SHA256.hash(data: Data(bytes: key, count: len))
    return "SHA256:" + Data(digest).base64EncodedString().replacingOccurrences(of: "=", with: "")
  }

  func authenticate(user: String, password: String, deadline: Deadline) throws {
    self.password = password
    defer { self.password = "" }
    libssh2_session_abstract(session).pointee = Unmanaged.passUnretained(self).toOpaque()
    let rc = try retry(deadline) {
      libssh2_userauth_keyboard_interactive_ex(session, user, UInt32(user.utf8.count), answerAllPrompts)
    }
    guard rc == 0 else {
      throw rc == LIBSSH2_ERROR_AUTHENTICATION_FAILED ? CameraError.auth : CameraError.io("SSH auth error \(rc)")
    }
  }

  fileprivate var secret: String { password }

  /// direct-tcpip to "localhost":15740 on the camera ("127.0.0.1" is administratively prohibited).
  func openChannel(deadline: Deadline) throws -> SshChannelStream {
    while true {
      try deadline.check()
      if let ch = libssh2_channel_direct_tcpip_ex(session, "localhost", 15740, "127.0.0.1", 0) {
        return SshChannelStream(session: self, channel: ch)
      }
      guard libssh2_session_last_errno(session) == LIBSSH2_ERROR_EAGAIN else { throw CameraError.io("SSH channel open failed") }
      wait(ms: deadline.sliceMs)
    }
  }

  /// Best effort, a dead socket must not hang teardown.
  func bestEffort(_ body: () -> Int32) {
    // not `for ... where body() == EAGAIN`: `where` filters iterations, so body() would run (and free) 10 times
    for _ in 0..<10 {
      guard body() == LIBSSH2_ERROR_EAGAIN else { return }
      wait(ms: 20)
    }
  }

  func close() {
    bestEffort { libssh2_session_disconnect_ex(session, 11, "bye", "") }
    bestEffort { libssh2_session_free(session) }
    Darwin.close(fd)
  }
}

private let answerAllPrompts: @convention(c) (
  UnsafePointer<CChar>?, Int32, UnsafePointer<CChar>?, Int32, Int32,
  UnsafePointer<LIBSSH2_USERAUTH_KBDINT_PROMPT>?, UnsafeMutablePointer<LIBSSH2_USERAUTH_KBDINT_RESPONSE>?,
  UnsafeMutablePointer<UnsafeMutableRawPointer?>?
) -> Void = { _, _, _, _, count, _, responses, abstract in
  guard let responses, let raw = abstract?.pointee else { return }
  let pw = Unmanaged<SshSession>.fromOpaque(raw).takeUnretainedValue().secret
  for i in 0..<Int(count) {
    responses[i].text = strdup(pw)  // libssh2 frees it
    responses[i].length = UInt32(pw.utf8.count)
  }
}

final class SshChannelStream: ByteStream {
  private let session: SshSession
  private var channel: OpaquePointer?
  private var scratch = [CChar](repeating: 0, count: readChunk)
  var pollFds: [Int32] { [session.fd] }

  init(session: SshSession, channel: OpaquePointer) {
    self.session = session
    self.channel = channel
  }

  func read(into buffer: inout Data) throws -> Bool {
    guard let channel else { throw CameraError.io("channel closed") }
    let n = libssh2_channel_read_ex(channel, 0, &scratch, scratch.count)
    if n > 0 {
      scratch.withUnsafeBytes { buffer.append($0.bindMemory(to: UInt8.self).baseAddress!, count: n) }
      return true
    }
    if n == 0 || n == Int(LIBSSH2_ERROR_EAGAIN) {
      if libssh2_channel_eof(channel) == 1 { throw CameraError.io("channel closed") }
      return false
    }
    throw CameraError.io("channel read failed")
  }

  func write(_ data: Data, deadline: Deadline) throws {
    guard let channel else { throw CameraError.io("channel closed") }
    var offset = 0
    while offset < data.count {
      try deadline.check()
      let n = data.withUnsafeBytes {
        libssh2_channel_write_ex(channel, 0, $0.baseAddress!.assumingMemoryBound(to: CChar.self) + offset, data.count - offset)
      }
      if n > 0 {
        offset += n
      } else if n == Int(LIBSSH2_ERROR_EAGAIN) {
        session.wait(ms: deadline.sliceMs)
      } else {
        throw CameraError.io("channel write failed")
      }
    }
  }

  func close() {
    guard let ch = channel else { return }
    channel = nil
    session.bestEffort { libssh2_channel_close(ch) }
    session.bestEffort { libssh2_channel_free(ch) }
  }
}
