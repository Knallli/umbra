import Foundation

private let maxPacket = 64 * 1024 * 1024
private let replyTimeout = 30.0

extension Data {
  func le16(_ at: Int) -> UInt16 { UInt16(self[startIndex + at]) | UInt16(self[startIndex + at + 1]) << 8 }
  func le32(_ at: Int) -> UInt32 { UInt32(le16(at)) | UInt32(le16(at + 2)) << 16 }
  mutating func put16(_ v: UInt16) { append(contentsOf: [UInt8(v & 0xFF), UInt8(v >> 8)]) }
  mutating func put32(_ v: UInt32) { put16(UInt16(v & 0xFFFF)); put16(UInt16(v >> 16)) }
  mutating func put64(_ v: UInt64) { put32(UInt32(v & 0xFFFF_FFFF)); put32(UInt32(v >> 32)) }
}

struct Packet {
  let type: UInt32
  let payload: Data
}

/// Splits a ByteStream into PTP/IP packets (u32 length incl. header, u32 type, payload).
final class PacketStream {
  let stream: ByteStream
  private var buffer = Data()

  init(_ stream: ByteStream) { self.stream = stream }

  /// Next complete packet, or nil if none is available right now.
  func next() throws -> Packet? {
    while true {
      if let p = try parse() { return p }
      if !(try stream.read(into: &buffer)) { return nil }
    }
  }

  private func parse() throws -> Packet? {
    guard buffer.count >= 8 else { return nil }
    let len = Int(buffer.le32(0))
    guard len >= 8, len <= maxPacket else { throw CameraError.io("invalid packet length") }
    guard buffer.count >= len else { return nil }
    let packet = Packet(type: buffer.le32(4), payload: buffer.subdata(in: 8..<len))
    buffer = buffer.subdata(in: len..<buffer.count)
    return packet
  }

  func send(_ type: UInt32, _ payload: Data, deadline: Deadline) throws {
    var out = Data()
    out.put32(UInt32(8 + payload.count))
    out.put32(type)
    out.append(payload)
    try stream.write(out, deadline: deadline)
  }
}

struct PtpReply {
  var code: UInt16
  var params: [UInt32]
  var data: Data
}

/// PTP/IP over two ByteStreams (command, event); layout in docs/PTPIP.md §2.
final class PtpIpClient {
  private let cmd: PacketStream
  private let evt: PacketStream
  private let cancel: CancelFlag
  private var tid: UInt32 = 0
  var onEvent: (UInt16, [UInt32]) -> Void = { _, _ in }

  init(command: ByteStream, event: ByteStream, cancel: CancelFlag) {
    cmd = PacketStream(command)
    evt = PacketStream(event)
    self.cancel = cancel
  }

  func close() {
    cmd.stream.close()
    evt.stream.close()
  }

  func handshake(guid: Data, name: String) throws {
    let deadline = Deadline(seconds: 10, cancel: cancel)
    var req = guid
    for u in name.utf16 { req.put16(u) }
    req.put16(0)
    req.put32(0x0001_0000)
    try cmd.send(1, req, deadline: deadline)
    let ack = try waitFor(cmd, type: 2, deadline: deadline)
    guard ack.payload.count >= 20 else { throw CameraError.initFailed("InitCommandAck too short") }
    var evReq = Data()
    evReq.put32(ack.payload.le32(0))
    try evt.send(3, evReq, deadline: deadline)
    _ = try waitFor(evt, type: 4, deadline: deadline)
  }

  private func waitFor(_ ps: PacketStream, type: UInt32, deadline: Deadline) throws -> Packet {
    while true {
      try deadline.check()
      guard let p = try ps.next() else {
        waitFds(ps.stream.pollFds, ms: deadline.sliceMs)
        continue
      }
      switch p.type {
      case type: return p
      case 5: throw CameraError.initFailed("InitFail reason \(p.payload.count >= 4 ? p.payload.le32(0) : 0)")
      case 13: try ps.send(14, Data(), deadline: deadline)
      default: break
      }
    }
  }

  /// One transaction. Data-in payloads go to `sink` when given, otherwise into the reply.
  func transaction(op: UInt16, params: [UInt32], dataOut: Data? = nil, sink: ((Data) throws -> Void)? = nil) throws -> PtpReply {
    // OpenSession restarts the transaction counter.
    if op == 0x1002 { tid = 0 } else { tid += 1 }
    let id = tid
    var deadline = Deadline(seconds: replyTimeout, cancel: cancel)

    var req = Data()
    req.put32(dataOut == nil ? 1 : 2)
    req.put16(op)
    req.put32(id)
    for p in params { req.put32(p) }
    try cmd.send(6, req, deadline: deadline)
    if let out = dataOut {
      var start = Data()
      start.put32(id)
      start.put64(UInt64(out.count))
      try cmd.send(9, start, deadline: deadline)
      var end = Data()
      end.put32(id)
      end.append(out)
      try cmd.send(12, end, deadline: deadline)
    }

    var received = Data()
    while true {
      try deadline.check()
      var progressed = false
      while let e = try evt.next() {
        progressed = true
        try handleEvent(e, deadline: deadline)
      }
      if let p = try cmd.next() {
        progressed = true
        deadline = Deadline(seconds: replyTimeout, cancel: cancel)
        switch p.type {
        case 10, 12:
          guard p.payload.count >= 4 else { throw CameraError.io("short data packet") }
          let chunk = p.payload.subdata(in: 4..<p.payload.count)
          if let sink { try sink(chunk) } else { received.append(chunk) }
        case 7:
          guard p.payload.count >= 6 else { throw CameraError.io("short response") }
          return PtpReply(code: p.payload.le16(0), params: words(p.payload, from: 6), data: received)
        case 11: return PtpReply(code: 0x201F, params: [], data: received)
        case 13: try cmd.send(14, Data(), deadline: deadline)
        default: break  // StartData and unknown types
        }
      }
      if !progressed { waitFds(cmd.stream.pollFds + evt.stream.pollFds, ms: deadline.sliceMs) }
    }
  }

  /// Drains the event channel (and answers probes) while no transaction is running.
  func pump() throws {
    let deadline = Deadline(seconds: 5, cancel: cancel)
    while let e = try evt.next() { try handleEvent(e, deadline: deadline) }
    while let p = try cmd.next() {
      if p.type == 13 { try cmd.send(14, Data(), deadline: deadline) }
    }
  }

  private func handleEvent(_ p: Packet, deadline: Deadline) throws {
    switch p.type {
    case 8 where p.payload.count >= 6: onEvent(p.payload.le16(0), words(p.payload, from: 6))
    case 13: try evt.send(14, Data(), deadline: deadline)
    default: break
    }
  }

  private func words(_ d: Data, from: Int) -> [UInt32] {
    stride(from: from, to: d.count - 3, by: 4).map { d.le32($0) }
  }
}
