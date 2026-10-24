import CoreImage
import CoreImage.CIFilterBuiltins
import ImageIO
import UniformTypeIdentifiers
import Vision

/// Feathered subject mask at proxy size (<= 1024 px), cached per source.
final class MaskEntry {
  let w: Int, h: Int
  let bytes: [UInt8] // rows top to bottom, 255 = subject
  let box: CGRect    // normalized, top-left origin
  let image: CIImage
  init(w: Int, h: Int, bytes: [UInt8], box: CGRect) {
    self.w = w; self.h = h; self.bytes = bytes; self.box = box
    image = CIImage(bitmapData: Data(bytes), bytesPerRow: w, size: CGSize(width: w, height: h), format: .R8, colorSpace: nil)
  }
}

enum Subject {
  static let lock = NSLock()
  static var cache: [(String, MaskEntry?)] = []

  /// Vision chain: foreground instances (all), person segmentation, attention saliency. Nil if nothing is found.
  static func entry(for url: URL) throws -> MaskEntry? {
    let key = "\(url.path)@\(Source.mtime(url))"
    lock.lock()
    let hit = cache.first { $0.0 == key }
    lock.unlock()
    if let hit { return hit.1 }
    let img = Pipeline.resize(try Source.decode(url, maxDimension: 1024, cache: false), maxDimension: 1024)
    let e = compute(img)
    lock.lock()
    cache.insert((key, e), at: 0)
    if cache.count > 2 { cache.removeLast() }
    lock.unlock()
    return e
  }

  static func compute(_ img: CIImage) -> MaskEntry? {
    let handler = VNImageRequestHandler(ciImage: img, options: [:])

    // The foreground request has no simulator implementation: perform throws there and we fall through.
    let fg = VNGenerateForegroundInstanceMaskRequest()
    if (try? handler.perform([fg])) != nil, let obs = fg.results?.first, !obs.allInstances.isEmpty,
      let pb = try? obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: handler),
      let m = finish(CIImage(cvPixelBuffer: pb), size: img.extent.size) { return m }

    let person = VNGeneratePersonSegmentationRequest()
    person.qualityLevel = .balanced
    if (try? handler.perform([person])) != nil, let pb = person.results?.first?.pixelBuffer,
      let m = finish(CIImage(cvPixelBuffer: pb), size: img.extent.size) { return m }

    let sal = VNGenerateAttentionBasedSaliencyImageRequest()
    if (try? handler.perform([sal])) != nil, let obs = sal.results?.first, !(obs.salientObjects ?? []).isEmpty {
      let pb = obs.pixelBuffer
      CVPixelBufferLockBaseAddress(pb, .readOnly)
      defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
      let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
      guard let base = CVPixelBufferGetBaseAddress(pb) else { return nil }
      let stride = CVPixelBufferGetBytesPerRow(pb)
      var vals = [Float](repeating: 0, count: w * h)
      for y in 0..<h {
        let row = base.advanced(by: y * stride).assumingMemoryBound(to: Float.self)
        for x in 0..<w { vals[y * w + x] = row[x] }
      }
      let mx = max(vals.max() ?? 0, 1e-6)
      // keep the hot part of the heat map: smoothstep 0.35...0.7 of the maximum
      let bytes: [UInt8] = vals.map {
        let t = Double(($0 / mx - 0.35) / 0.35).clamped(0, 1)
        return UInt8((t * t * (3 - 2 * t) * 255).rounded())
      }
      let m = CIImage(bitmapData: Data(bytes), bytesPerRow: w, size: CGSize(width: w, height: h), format: .R8, colorSpace: nil)
      return finish(m, size: img.extent.size)
    }
    return nil
  }

  /// Scales to `size`, feathers, renders to bytes, derives the box. Nil if the mask covers < 0.5 % of the frame.
  static func finish(_ m: CIImage, size: CGSize) -> MaskEntry? {
    let w = Int(size.width), h = Int(size.height)
    guard w > 0, h > 0 else { return nil }
    let e = m.extent
    var img = m.transformed(by: CGAffineTransform(translationX: -e.minX, y: -e.minY)
      .concatenating(CGAffineTransform(scaleX: size.width / e.width, y: size.height / e.height)))
    img = img.clampedToExtent().cropped(to: CGRect(origin: .zero, size: size))
    img = Effects.blur(img, radius: 0.004 * Double(max(w, h)))
    var bytes = [UInt8](repeating: 0, count: w * h)
    bytes.withUnsafeMutableBytes {
      Pipeline.context.render(img, toBitmap: $0.baseAddress!, rowBytes: w, bounds: CGRect(origin: .zero, size: size), format: .R8, colorSpace: nil)
    }
    var minX = w, minY = h, maxX = -1, maxY = -1, count = 0
    for y in 0..<h {
      for x in 0..<w where bytes[y * w + x] >= 128 {
        count += 1
        minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
      }
    }
    guard Double(count) / Double(w * h) >= 0.005 else { return nil }
    let box = CGRect(x: Double(minX) / Double(w), y: Double(minY) / Double(h),
      width: Double(maxX - minX + 1) / Double(w), height: Double(maxY - minY + 1) / Double(h))
    return MaskEntry(w: w, h: h, bytes: bytes, box: box)
  }

  /// AsyncFunction body: grayscale PNG at `maxDimension` plus the box.
  static func maskFile(src: String, maxDimension: Double) throws -> [String: Any]? {
    let url = Source.url(from: src)
    return try Source.withAccess(url) {
      guard let m = try entry(for: url) else { return nil }
      return try pngFile(m, maxDimension: maxDimension)
    }
  }

  /// Grayscale PNG in caches at `maxDimension` plus the box of `m`.
  static func pngFile(_ m: MaskEntry, maxDimension: Double) throws -> [String: Any] {
    do {
      let scale = maxDimension / Double(max(m.w, m.h))
      let ow = max(1, Int((Double(m.w) * scale).rounded())), oh = max(1, Int((Double(m.h) * scale).rounded()))
      let gray = CGColorSpaceCreateDeviceGray()
      guard let provider = CGDataProvider(data: Data(m.bytes) as CFData),
        let small = CGImage(width: m.w, height: m.h, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: m.w, space: gray,
          bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue), provider: provider, decode: nil,
          shouldInterpolate: true, intent: .defaultIntent),
        let ctx = CGContext(data: nil, width: ow, height: oh, bitsPerComponent: 8, bytesPerRow: 0, space: gray,
          bitmapInfo: CGImageAlphaInfo.none.rawValue)
      else { throw EncodeException("Mask rendering failed") }
      ctx.interpolationQuality = .high
      ctx.draw(small, in: CGRect(x: 0, y: 0, width: ow, height: oh))
      guard let out = ctx.makeImage() else { throw EncodeException("Mask rendering failed") }
      let dest: URL
      do {
        let caches = try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        dest = caches.appendingPathComponent("image-engine/\(UUID().uuidString).png")
        try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
      } catch {
        throw IoException("Cannot prepare destination: \(error.localizedDescription)")
      }
      guard let d = CGImageDestinationCreateWithURL(dest as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        throw IoException("Cannot open destination \(dest.lastPathComponent)")
      }
      CGImageDestinationAddImage(d, out, nil)
      guard CGImageDestinationFinalize(d) else { throw EncodeException("Encoding failed") }
      return [
        "uri": dest.absoluteString,
        "box": ["x": m.box.minX, "y": m.box.minY, "w": m.box.width, "h": m.box.height],
      ]
    }
  }
}

enum Analysis {
  /// 64-bin RGB + luma histogram of a rendered image (sRGB, <= 512 px), tallest bin = 1.
  static func histogram(uri: String) throws -> [String: Any] {
    let url = Source.url(from: uri)
    return try Source.withAccess(url) {
      guard FileManager.default.fileExists(atPath: url.path) else { throw DecodeException("File missing: \(url.lastPathComponent)") }
      guard let src = CIImage(contentsOf: url, options: [.applyOrientationProperty: true]) else {
        throw DecodeException("Cannot decode image \(url.lastPathComponent)")
      }
      let img = Pipeline.resize(src, maxDimension: 512)
      let w = Int(img.extent.width), h = Int(img.extent.height)
      var px = [UInt8](repeating: 0, count: w * h * 4)
      px.withUnsafeMutableBytes {
        Pipeline.context.render(img, toBitmap: $0.baseAddress!, rowBytes: w * 4, bounds: img.extent, format: .RGBA8, colorSpace: Pipeline.sRGB)
      }
      var bins = [[Double]](repeating: [Double](repeating: 0, count: 64), count: 4)
      var lo = 0, hi = 0
      for i in 0..<(w * h) {
        let r = Int(px[i * 4]), g = Int(px[i * 4 + 1]), b = Int(px[i * 4 + 2])
        bins[0][r >> 2] += 1; bins[1][g >> 2] += 1; bins[2][b >> 2] += 1
        let y = (2126 * r + 7152 * g + 722 * b) / 10000
        bins[3][min(63, y >> 2)] += 1
        if min(r, min(g, b)) == 0 { lo += 1 }
        if max(r, max(g, b)) == 255 { hi += 1 }
      }
      let peak = max(bins.map { $0.max() ?? 0 }.max() ?? 1, 1)
      let n = Double(max(w * h, 1))
      return [
        "r": bins[0].map { $0 / peak }, "g": bins[1].map { $0 / peak }, "b": bins[2].map { $0 / peak }, "luma": bins[3].map { $0 / peak },
        "clipShadows": Double(lo) / n, "clipHighlights": Double(hi) / n,
      ]
    }
  }
}
