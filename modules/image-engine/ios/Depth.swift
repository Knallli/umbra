import CoreImage
import CoreImage.CIFilterBuiltins
import CoreML
import CoreVideo

/// Lens blur from monocular depth, Depth Anything V2 Small (ADR 0011). Everything here runs on `ImageEngineModule.queue`.
enum Depth {
  static let modelId = "depth-anything-v2-small"
  static let packageName = "DepthAnythingV2SmallF16"
  // The model takes a fixed 518 x 392 image and returns a Grayscale16Half depth image of the same size; the frame is squeezed like in Masks.
  static let inputWidth = 518, inputHeight = 392

  /// Relative depth of one source, normalized per image to 0..1 (1 = near), top row first.
  final class Map {
    let key: String
    let w: Int, h: Int
    let values: [Float]
    let image: CIImage
    var autoFocus: Float?
    init(key: String, w: Int, h: Int, values: [Float]) {
      self.key = key; self.w = w; self.h = h; self.values = values
      image = CIImage(bitmapData: Data(bytes: values, count: values.count * 4), bytesPerRow: w * 4, size: CGSize(width: w, height: h), format: .Rf, colorSpace: nil)
    }
  }

  private static let lock = NSLock()
  private static var maps: [Map] = []

  static func unloadAll() {
    lock.lock(); maps = []; lock.unlock()
  }

  static func quantile(_ a: [Float], _ q: Double) -> Float {
    guard !a.isEmpty else { return 0.5 }
    let s = a.sorted()
    return s[min(s.count - 1, Int(Double(s.count) * q))]
  }

  // MARK: model

  static func map(_ url: URL) throws -> Map {
    let k = Masks.key(url)
    lock.lock()
    let hit = maps.first { $0.key == k }
    lock.unlock()
    if let hit { return hit }
    let model = try ModelStore.model(modelId, packageName)

    let src = Pipeline.resize(try Source.decode(url, maxDimension: 1024, cache: false), maxDimension: 1024)
    let e = src.extent
    let sq = src.transformed(by: CGAffineTransform(translationX: -e.minX, y: -e.minY)
      .concatenating(CGAffineTransform(scaleX: CGFloat(inputWidth) / e.width, y: CGFloat(inputHeight) / e.height)))
    var pb: CVPixelBuffer?
    CVPixelBufferCreate(nil, inputWidth, inputHeight, kCVPixelFormatType_32BGRA,
      [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pb)
    guard let pb else { throw DecodeException("Cannot allocate the depth input") }
    Pipeline.context.render(sq, to: pb, bounds: CGRect(x: 0, y: 0, width: inputWidth, height: inputHeight), colorSpace: Pipeline.sRGB)

    let out = try model.prediction(from: MLDictionaryFeatureProvider(dictionary: ["image": MLFeatureValue(pixelBuffer: pb)]))
    guard let depth = out.featureValue(for: "depth")?.imageBufferValue else { throw DecodeException("Unexpected depth output") }
    let w = CVPixelBufferGetWidth(depth), h = CVPixelBufferGetHeight(depth)
    var v = [Float](repeating: 0, count: w * h)
    CVPixelBufferLockBaseAddress(depth, .readOnly)
    if let base = CVPixelBufferGetBaseAddress(depth) {
      let stride = CVPixelBufferGetBytesPerRow(depth)
      let half = CVPixelBufferGetPixelFormatType(depth) == kCVPixelFormatType_OneComponent16Half
      for y in 0..<h {
        let row = base + y * stride
        for x in 0..<w { v[y * w + x] = half ? Float(row.load(fromByteOffset: x * 2, as: Float16.self)) : row.load(fromByteOffset: x * 4, as: Float.self) }
      }
    }
    CVPixelBufferUnlockBaseAddress(depth, .readOnly)

    // Percentiles instead of min/max: a few outlier pixels must not squash the range.
    let lo = quantile(v, 0.02), hi = quantile(v, 0.98)
    let span = max(hi - lo, 1e-6)
    v = v.map { (($0 - lo) / span).clamped(0, 1) }
    let m = Map(key: k, w: w, h: h, values: v)
    lock.lock()
    maps.insert(m, at: 0)
    if maps.count > 2 { maps.removeLast() }
    lock.unlock()
    return m
  }

  // MARK: focus

  /// Median depth of the 5 x 5 neighbourhood of a normalized point (top-left origin).
  static func depth(at p: PointValue, in m: Map) -> Float {
    let cx = Int((p.x.clamped(0, 1) * Double(m.w - 1)).rounded()), cy = Int((p.y.clamped(0, 1) * Double(m.h - 1)).rounded())
    var a = [Float]()
    for y in max(0, cy - 2)...min(m.h - 1, cy + 2) { for x in max(0, cx - 2)...min(m.w - 1, cx + 2) { a.append(m.values[y * m.w + x]) } }
    return quantile(a, 0.5)
  }

  /// Auto focus: median depth inside the Vision subject, else the nearest 10 % of the frame.
  static func autoFocus(_ m: Map, url: URL) -> Float {
    if let f = m.autoFocus { return f }
    var f = quantile(m.values, 0.9)
    if let s = try? Subject.entry(for: url) {
      var inside = [Float]()
      for y in 0..<s.h { for x in 0..<s.w where s.bytes[y * s.w + x] > 127 { inside.append(m.values[(y * m.h / s.h) * m.w + x * m.w / s.w]) } }
      if inside.count >= 50 { f = quantile(inside, 0.5) }
    }
    m.autoFocus = f
    return f
  }

  // MARK: rendering

  /// Step 5c: blur grows with the distance in depth from the focus, outside a sharp band. A missing model skips the step.
  static func apply(_ lb: LensBlurValue, to input: CIImage, url: URL) -> CIImage {
    guard lb.amount > 0, let m = try? map(url) else { return input }
    let e = input.extent
    let ref = Double(min(e.width, e.height))
    let focus = lb.focus.map { depth(at: $0, in: m) } ?? autoFocus(m, url: url)

    var d = m.image.samplingLinear().transformed(by: CGAffineTransform(scaleX: e.width / CGFloat(m.w), y: e.height / CGFloat(m.h))
      .concatenating(CGAffineTransform(translationX: e.minX, y: e.minY)))
    d = d.clampedToExtent().cropped(to: e)
    // The model's grid is coarse: pull the depth edges onto the image edges.
    d = Kernels.guided(d, guide: Effects.luma(Effects.toEncoded(input)), radius: max(2, 0.01 * ref), eps: 0.005)
    let band = Float(lb.range.clamped(0, 100) / 100 * 0.35)
    let w = Kernels.apply("depthWeight", [d, focus, band, Float(0.1)], extent: e, fallback: d)

    let f = CIFilter.maskedVariableBlur()
    f.inputImage = input.clampedToExtent()
    f.mask = w
    f.radius = Float(lb.amount.clamped(0, 100) / 100 * 0.025 * ref)
    return f.outputImage?.cropped(to: e) ?? input
  }
}
