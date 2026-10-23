import CoreImage
import ImageIO

enum Source {
  static let rawExtensions: Set<String> = ["arw", "dng"]

  static func url(from s: String) -> URL {
    if let u = URL(string: s), u.isFileURL { return u }
    return URL(fileURLWithPath: s.hasPrefix("file://") ? String(s.dropFirst(7)) : s)
  }

  /// Runs `body` with security-scoped access (no-op for ordinary paths).
  static func withAccess<T>(_ url: URL, _ body: () throws -> T) rethrows -> T {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    return try body()
  }

  static func isRaw(_ url: URL) -> Bool { rawExtensions.contains(url.pathExtension.lowercased()) }

  /// Decodes with orientation applied. `maxDimension` lets RAW decode at reduced size.
  static func decode(_ url: URL, maxDimension: Double? = nil) throws -> CIImage {
    // CIRAWFilter opens a missing file fine and only fails at outputImage, which reads like a decoder problem
    guard FileManager.default.fileExists(atPath: url.path) else { throw DecodeException("File missing: \(url.lastPathComponent)") }
    if isRaw(url) {
      guard let raw = CIRAWFilter(imageURL: url) else {
        throw DecodeException("Cannot open RAW file \(url.lastPathComponent)")
      }
      if let maxDimension, let size = pixelSize(url), max(size.width, size.height) > maxDimension {
        raw.scaleFactor = Float(maxDimension / max(size.width, size.height))
      }
      guard let out = raw.outputImage else { throw DecodeException("RAW decode failed") }
      return out
    }
    guard let img = CIImage(contentsOf: url, options: [.applyOrientationProperty: true]) else {
      throw DecodeException("Cannot decode image \(url.lastPathComponent)")
    }
    return img
  }

  static func properties(_ url: URL) -> [CFString: Any]? {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any]
  }

  static func pixelSize(_ url: URL) -> CGSize? {
    guard let p = properties(url), let w = p[kCGImagePropertyPixelWidth] as? Double,
      let h = p[kCGImagePropertyPixelHeight] as? Double else { return nil }
    let o = (p[kCGImagePropertyOrientation] as? Int) ?? 1
    return (5...8).contains(o) ? CGSize(width: h, height: w) : CGSize(width: w, height: h)
  }

  static func isWideGamut(_ url: URL) -> Bool {
    if isRaw(url) { return true }
    let name = (properties(url)?[kCGImagePropertyProfileName] as? String)?.lowercased() ?? ""
    return ["p3", "adobe", "prophoto", "2020"].contains { name.contains($0) }
  }
}
