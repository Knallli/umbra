import CoreImage
import CoreImage.CIFilterBuiltins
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
  static func isDng(_ url: URL) -> Bool { url.pathExtension.lowercased() == "dng" }

  // MARK: decode + cache

  /// Decoder-side recipe parameters (RAW only). Equal params reuse the cached decode.
  struct DecoderParams: Equatable {
    var exposure = 0.0, temperature = 0.0, tint = 0.0, noise = 0.0, colorNoise = 0.0
    /// CIRAWFilter.extendedDynamicRangeAmount: 0 = SDR, 1 = default extended range (HDR preview / export).
    var edr = 0.0
  }

  /// Which decoder noise controls exist for a file (per decoder version); the pipeline falls back to CINoiseReduction for luminance.
  static var noiseSupport: [String: (lum: Bool, color: Bool)] = [:]
  /// RAW tint units per recipe tint point: +-100 maps to +-30 of the decoder's +-150 range (strong but usable).
  static let rawTintScale = 0.3

  /// One decoded source per (file, working size). Keeps the CIRAWFilter so decoder params can be re-applied cheaply.
  final class Entry {
    let key: String
    let small: Bool // thumbnails live in their own slots so they never evict the editor preview
    var filter: CIRAWFilter?
    var asShot = (chroma: CGPoint.zero, temp: Float(6500), tint: Float(0), lum: Float(0), color: Float(0))
    var params: DecoderParams?
    var image: CIImage?
    var base: CIImage? // decode with default params (compare view), kept next to the edited one so toggling does not re-decode
    init(key: String, small: Bool = false) { self.key = key; self.small = small }
  }

  static let lock = NSLock()
  static var entries: [Entry] = []
  static let maxEntries = 2 // per class (preview / small)
  static let smallLimit = 512.0
  /// Largest working size that is kept materialized (editor previews); exports stream straight from the decoder.
  static let cacheLimit = 3000.0
  static let linearSpace = CGColorSpace(name: CGColorSpace.extendedLinearSRGB)!

  static func entry(_ key: String, small: Bool) -> Entry {
    lock.lock(); defer { lock.unlock() }
    if let i = entries.firstIndex(where: { $0.key == key }) {
      let e = entries.remove(at: i)
      entries.insert(e, at: 0)
      return e
    }
    let e = Entry(key: key, small: small)
    entries.insert(e, at: 0)
    if entries.filter({ $0.small == small }).count > maxEntries, let i = entries.lastIndex(where: { $0.small == small }) {
      entries.remove(at: i)
    }
    return e
  }

  static func mtime(_ url: URL) -> TimeInterval {
    ((try? FileManager.default.attributesOfItem(atPath: url.path)[.modificationDate]) as? Date)?.timeIntervalSince1970 ?? 0
  }

  /// Decodes with orientation applied. `maxDimension` (long edge) lets RAW decode at reduced size and downscales other files;
  /// working sizes up to `cacheLimit` are materialized and cached.
  static func decode(_ url: URL, maxDimension: Double? = nil, params: DecoderParams = DecoderParams(), cache: Bool = true) throws -> CIImage {
    // CIRAWFilter opens a missing file fine and only fails at outputImage, which reads like a decoder problem
    guard FileManager.default.fileExists(atPath: url.path) else { throw DecodeException("File missing: \(url.lastPathComponent)") }
    let size = pixelSize(url)
    let long = size.map { Double(max($0.width, $0.height)) }
    var target: Double? = (maxDimension != nil && long != nil && long! > maxDimension!) ? maxDimension : nil
    let cacheable = cache && target != nil && target! <= cacheLimit
    // Round up to a multiple of 256 so crop changes (which shift the working size slightly) keep hitting the same entry.
    if let t = target, let long { target = long > (t / 256).rounded(.up) * 256 ? (t / 256).rounded(.up) * 256 : nil }
    let e = cacheable ? entry("\(url.path)@\(Int(target ?? long ?? 0))@\(mtime(url))", small: (maxDimension ?? 0) <= smallLimit) : Entry(key: "")

    if isRaw(url) {
      if e.filter == nil {
        guard let f = CIRAWFilter(imageURL: url) else { throw DecodeException("Cannot open RAW file \(url.lastPathComponent)") }
        if let target, let long { f.scaleFactor = Float(target / long) }
        // Newest decoder; set before reading defaults and `is...Supported`, which depend on the version.
        let wanted: [CIRAWDecoderVersion] = isDng(url) ? [.version9DNG] : [.version9]
        if let v = wanted.first(where: { f.supportedDecoderVersions.contains($0) }) { f.decoderVersion = v }
        if #available(iOS 26.0, *), f.isHighlightRecoverySupported { f.isHighlightRecoveryEnabled = true }
        if f.isLensCorrectionSupported { f.isLensCorrectionEnabled = true }
        e.asShot = (f.neutralChromaticity, f.neutralTemperature, f.neutralTint, f.luminanceNoiseReductionAmount, f.colorNoiseReductionAmount)
        e.filter = f
        lock.lock(); noiseSupport[url.path] = (f.isLuminanceNoiseReductionSupported, f.isColorNoiseReductionSupported); lock.unlock()
      }
      let isBase = params == DecoderParams()
      if isBase, let img = e.base { return img }
      if !isBase, let img = e.image, e.params == params { return img }
      let f = e.filter!
      configure(f, e, params)
      guard let out = f.outputImage else { throw DecodeException("RAW decode failed") }
      guard cacheable else { return out }
      let img = materialize(out)
      if isBase { e.base = img } else { e.image = img; e.params = params }
      return img
    }

    if let img = e.image { return img }
    guard var img = CIImage(contentsOf: url, options: [.applyOrientationProperty: true]) else {
      throw DecodeException("Cannot decode image \(url.lastPathComponent)")
    }
    if let target, let long {
      let f = CIFilter.lanczosScaleTransform()
      f.inputImage = img
      f.scale = Float(target / long)
      f.aspectRatio = 1
      img = f.outputImage ?? img
    }
    guard cacheable else { return img }
    img = materialize(img)
    e.image = img
    return img
  }

  /// Exposure and white balance relative to as-shot, noise reduction on top of the decoder defaults (0 = default).
  static func configure(_ f: CIRAWFilter, _ e: Entry, _ p: DecoderParams) {
    f.exposure = Float(p.exposure)
    f.extendedDynamicRangeAmount = Float(p.edr)
    if p.temperature == 0 && p.tint == 0 {
      f.neutralChromaticity = e.asShot.chroma
    } else {
      // Mired shift keeps the slider perceptually even: +100 is about -50 mired (5500 K -> ~7500 K = warmer).
      let mired = 1e6 / Double(e.asShot.temp) - p.temperature / 100 * 50
      f.neutralTemperature = Float((1e6 / max(mired, 20)).clamped(2000, 50000))
      f.neutralTint = (e.asShot.tint + Float(p.tint * rawTintScale)).clamped(-150, 150)
    }
    if f.isLuminanceNoiseReductionSupported {
      f.luminanceNoiseReductionAmount = e.asShot.lum + (1 - e.asShot.lum) * Float(p.noise / 100)
    }
    if f.isColorNoiseReductionSupported {
      f.colorNoiseReductionAmount = e.asShot.color + (1 - e.asShot.color) * Float(p.colorNoise / 100)
    }
  }

  /// Renders into a half-float bitmap (extended linear sRGB) so slider drags do not re-decode.
  static func materialize(_ img: CIImage) -> CIImage {
    let r = img.extent.integral
    guard let cg = Pipeline.context.createCGImage(img, from: r, format: .RGBAh, colorSpace: linearSpace) else { return img }
    return CIImage(cgImage: cg)
  }

  // MARK: analysis proxy

  struct Proxy {
    let w: Int, h: Int
    let rgba: [Float] // linear extended sRGB, rows top to bottom
    let image: CIImage
    let isRaw: Bool
  }
  static var proxies: [(String, Proxy)] = []

  /// <= 512 px long edge, decoder defaults. Shared by auto-enhance and the dehaze estimate.
  static func proxy(_ url: URL) throws -> Proxy {
    let key = "\(url.path)@\(mtime(url))"
    lock.lock()
    let hit = proxies.first { $0.0 == key }?.1
    lock.unlock()
    if let hit { return hit }
    let img = Pipeline.resize(try decode(url, maxDimension: 512, cache: false), maxDimension: 512)
    let w = Int(img.extent.width), h = Int(img.extent.height)
    var px = [Float](repeating: 0, count: w * h * 4)
    px.withUnsafeMutableBytes {
      Pipeline.context.render(img, toBitmap: $0.baseAddress!, rowBytes: w * 16, bounds: img.extent, format: .RGBAf, colorSpace: linearSpace)
    }
    let image = CIImage(bitmapData: Data(bytes: px, count: px.count * 4), bytesPerRow: w * 16, size: CGSize(width: w, height: h),
      format: .RGBAf, colorSpace: linearSpace)
    let p = Proxy(w: w, h: h, rgba: px, image: image, isRaw: isRaw(url))
    lock.lock()
    proxies.insert((key, p), at: 0)
    if proxies.count > maxEntries { proxies.removeLast() }
    lock.unlock()
    return p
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
