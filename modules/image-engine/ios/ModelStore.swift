import CoreML
import CryptoKit
import ExpoModulesCore
import UIKit

final class ModelMissingException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
final class DownloadException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
final class ChecksumException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
final class CancelledException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}

struct ModelFileValue: Record {
  @Field var path: String = ""
  @Field var url: String = ""
  @Field var sha256: String = ""
  @Field var bytes: Double = 0
}

/// One entry of `modules/image-engine/models.json`; the manifest lives in TypeScript and is passed in.
struct ModelSpecValue: Record {
  @Field var id: String = ""
  @Field var version: String = ""
  @Field var packages: [String] = []
  @Field var files: [ModelFileValue] = []
}

/// On-demand Core ML models (ADR 0010): download with resume, sha256, one-time compile, lazy load, unload on memory pressure.
/// Layout: `<Application Support>/image-engine-models/<id>/{download, compiled/<package>.mlmodelc, ready}`.
enum ModelStore {
  private static let lock = NSLock()
  private static var loaded: [String: MLModel] = [:]
  private static var downloads: [String: FileDownloader] = [:]
  private static let memoryObserver = NotificationCenter.default.addObserver(
    forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
  ) { _ in unloadAll() }

  static func root() throws -> URL {
    _ = memoryObserver
    var url = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      .appendingPathComponent("image-engine-models", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? url.setResourceValues(values)
    return url
  }

  static func dir(_ id: String) throws -> URL {
    guard !id.isEmpty, !id.contains("/"), !id.contains("..") else { throw DownloadException("Invalid model id") }
    return try root().appendingPathComponent(id, isDirectory: true)
  }

  static func size(of url: URL) -> Int64 {
    guard let en = FileManager.default.enumerator(at: url, includingPropertiesForKeys: [.fileSizeKey]) else { return 0 }
    return en.reduce(Int64(0)) { $0 + Int64(((try? ($1 as? URL)?.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) ?? 0) }
  }

  static func isReady(_ spec: ModelSpecValue) -> Bool {
    guard let d = try? dir(spec.id) else { return false }
    return (try? String(contentsOf: d.appendingPathComponent("ready"), encoding: .utf8)) == spec.version
  }

  static func status(_ spec: ModelSpecValue) throws -> [String: Any] {
    let d = try dir(spec.id)
    let bytes = size(of: d)
    let state = isReady(spec) ? "ready" : (bytes > 0 ? "partial" : "missing")
    return ["state": state, "bytes": bytes, "total": spec.files.reduce(0) { $0 + $1.bytes }]
  }

  static func delete(_ id: String) throws {
    downloads[id]?.cancel()
    lock.lock(); loaded = loaded.filter { !$0.key.hasPrefix("\(id)/") }; lock.unlock()
    Masks.unloadAll()
    Depth.unloadAll()
    let d = try dir(id)
    if FileManager.default.fileExists(atPath: d.path) { try FileManager.default.removeItem(at: d) }
  }

  static func cancel(_ id: String) { downloads[id]?.cancel() }

  static func unloadAll() {
    lock.lock(); loaded = [:]; lock.unlock()
    Masks.unloadAll()
    Depth.unloadAll()
  }

  /// Compiled model, loaded on first use. `.cpuAndNeuralEngine` on device; the simulator has no ANE.
  static func model(_ id: String, _ package: String) throws -> MLModel {
    let key = "\(id)/\(package)"
    lock.lock()
    let hit = loaded[key]
    lock.unlock()
    if let hit { return hit }
    let url = try dir(id).appendingPathComponent("compiled/\(package).mlmodelc")
    guard FileManager.default.fileExists(atPath: url.path) else { throw ModelMissingException("Model \(id) is not downloaded") }
    let cfg = MLModelConfiguration()
    #if targetEnvironment(simulator)
    cfg.computeUnits = .cpuOnly
    #else
    cfg.computeUnits = .cpuAndNeuralEngine
    #endif
    let m = try MLModel(contentsOf: url, configuration: cfg)
    lock.lock(); loaded[key] = m; lock.unlock()
    return m
  }

  // MARK: download

  static func download(_ spec: ModelSpecValue, progress: @escaping (Double, Double) -> Void) async throws {
    let fm = FileManager.default
    let d = try dir(spec.id)
    let dl = d.appendingPathComponent("download", isDirectory: true)
    try fm.createDirectory(at: dl, withIntermediateDirectories: true)
    let total = spec.files.reduce(0) { $0 + $1.bytes }
    let downloader = FileDownloader()
    lock.lock()
    if downloads[spec.id] != nil { lock.unlock(); throw DownloadException("Download already running") }
    downloads[spec.id] = downloader
    lock.unlock()
    defer { lock.lock(); downloads[spec.id] = nil; lock.unlock() }

    var done = 0.0
    for f in spec.files {
      // Only the pinned Hugging Face revision from the manifest; redirects to its CDN are followed by URLSession.
      guard let url = URL(string: f.url), url.scheme == "https", url.host == "huggingface.co",
        !f.path.contains(".."), f.sha256.count == 64 else { throw DownloadException("Invalid manifest entry \(f.path)") }
      let target = dl.appendingPathComponent(f.path)
      if fm.fileExists(atPath: target.path) { done += f.bytes; progress(done, total); continue } // verified before the rename
      try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
      let part = target.appendingPathExtension("part")
      let base = done
      try await downloader.run(url: url, part: part) { written in progress(base + Double(written), total) }
      guard try sha256(part) == f.sha256.lowercased() else {
        try? fm.removeItem(at: part)
        throw ChecksumException("Checksum mismatch for \(f.path)")
      }
      try fm.moveItem(at: part, to: target)
      done += f.bytes
      progress(done, total)
    }

    // Compile once; the .mlpackage sources are not needed afterwards.
    let compiled = d.appendingPathComponent("compiled", isDirectory: true)
    try? fm.removeItem(at: compiled)
    try fm.createDirectory(at: compiled, withIntermediateDirectories: true)
    for p in spec.packages {
      let out = try await MLModel.compileModel(at: dl.appendingPathComponent(p))
      let name = (p as NSString).deletingPathExtension + ".mlmodelc"
      try fm.moveItem(at: out, to: compiled.appendingPathComponent(name))
    }
    try fm.removeItem(at: dl)
    try spec.version.write(to: d.appendingPathComponent("ready"), atomically: true, encoding: .utf8)
  }

  static func sha256(_ url: URL) throws -> String {
    let h = try FileHandle(forReadingFrom: url)
    defer { try? h.close() }
    var hasher = SHA256()
    while let chunk = try h.read(upToCount: 4 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }
}

/// Streams one file to `part`, resuming from its current size with a Range request.
final class FileDownloader: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private var session: URLSession?
  private var task: URLSessionDataTask?
  private var handle: FileHandle?
  private var cont: CheckedContinuation<Void, Error>?
  private var onBytes: ((Int) -> Void)?
  private var written = 0
  private var cancelled = false
  private var lastReport = Date.distantPast

  func cancel() {
    cancelled = true
    task?.cancel()
  }

  func run(url: URL, part: URL, onBytes: @escaping (Int) -> Void) async throws {
    if cancelled { throw CancelledException("Cancelled") }
    let fm = FileManager.default
    if !fm.fileExists(atPath: part.path) { fm.createFile(atPath: part.path, contents: nil) }
    let h = try FileHandle(forWritingTo: part)
    let offset = Int((try? h.seekToEnd()) ?? 0)
    handle = h
    written = offset
    self.onBytes = onBytes
    var req = URLRequest(url: url)
    req.timeoutInterval = 60
    if offset > 0 { req.setValue("bytes=\(offset)-", forHTTPHeaderField: "Range") }
    let s = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
    session = s
    defer { try? h.close(); s.finishTasksAndInvalidate() }
    try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
      cont = c
      task = s.dataTask(with: req)
      task?.resume()
    }
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    let code = (response as? HTTPURLResponse)?.statusCode ?? 0
    if code == 200, written > 0 { // server ignored the range: start over
      try? handle?.truncate(atOffset: 0)
      written = 0
    } else if code == 416 { // the part file already holds the whole file
      finish(nil)
      return completionHandler(.cancel)
    } else if code != 200 && code != 206 {
      finish(DownloadException("HTTP \(code)"))
      return completionHandler(.cancel)
    }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    do { try handle?.write(contentsOf: data) } catch { finish(DownloadException("Disk write failed: \(error.localizedDescription)")); dataTask.cancel(); return }
    written += data.count
    if Date().timeIntervalSince(lastReport) > 0.1 { lastReport = Date(); onBytes?(written) }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if let e = error as? URLError, e.code == .cancelled { finish(cancelled ? CancelledException("Cancelled") : nil) }
    else if let error { finish(DownloadException(error.localizedDescription)) }
    else { onBytes?(written); finish(nil) }
  }

  private func finish(_ error: Error?) {
    guard let c = cont else { return }
    cont = nil
    if let error { c.resume(throwing: error) } else { c.resume() }
  }
}
