import CoreImage
import CoreImage.CIFilterBuiltins
import CoreML
import CoreVideo

/// Tap-to-select masks with SAM 2.1 Tiny (ADR 0010). Everything here runs on `ImageEngineModule.queue`.
enum Masks {
  static let modelId = "sam2.1-tiny"
  static let encoderName = "SAM2_1TinyImageEncoderFLOAT16"
  static let promptName = "SAM2_1TinyPromptEncoderFLOAT16"
  static let decoderName = "SAM2_1TinyMaskDecoderFLOAT16"
  static let inputSize = 1024
  static let lowRes = 256
  static let maxPrompts = 12 // the decoder accepts up to 14 points

  /// Image encoder output for one source; reused for every tap.
  final class Embedding {
    let key: String
    let image: MLFeatureValue, s0: MLFeatureValue, s1: MLFeatureValue
    let owner: MLFeatureProvider // Core ML may recycle output buffers once the provider is gone
    init(key: String, owner: MLFeatureProvider, image: MLFeatureValue, s0: MLFeatureValue, s1: MLFeatureValue) { self.key = key; self.owner = owner; self.image = image; self.s0 = s0; self.s1 = s1 }
  }

  /// Decoded mask at 256 x 256 (logits, > 0 inside), top row first.
  final class PromptMask {
    let key: String
    let logits: [Float]
    let image: CIImage
    let box: CGRect? // normalized, top-left origin
    init(key: String, logits: [Float]) {
      self.key = key
      self.logits = logits
      let n = Masks.lowRes
      image = CIImage(bitmapData: Data(bytes: logits, count: logits.count * 4), bytesPerRow: n * 4, size: CGSize(width: n, height: n), format: .Rf, colorSpace: nil)
      var minX = n, minY = n, maxX = -1, maxY = -1
      for y in 0..<n { for x in 0..<n where logits[y * n + x] > 0 {
        minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
      } }
      box = maxX < 0 ? nil : CGRect(x: Double(minX) / Double(n), y: Double(minY) / Double(n),
        width: Double(maxX - minX + 1) / Double(n), height: Double(maxY - minY + 1) / Double(n))
    }
  }

  private static let lock = NSLock()
  private static var embeddings: [Embedding] = []
  private static var masks: [PromptMask] = []

  static func unloadAll() {
    lock.lock(); embeddings = []; masks = []; lock.unlock()
  }

  static func key(_ url: URL) -> String { "\(url.path)@\(Source.mtime(url))" }

  // MARK: encoder

  static func embedding(_ url: URL) throws -> Embedding {
    let k = key(url)
    lock.lock()
    let hit = embeddings.first { $0.key == k }
    lock.unlock()
    if let hit { return hit }
    let model = try ModelStore.model(modelId, encoderName)

    // Whole frame squeezed to 1024 x 1024 (what SAM 2 expects); prompts are normalized so the distortion cancels out.
    let src = Pipeline.resize(try Source.decode(url, maxDimension: Double(inputSize), cache: false), maxDimension: Double(inputSize))
    let e = src.extent
    let sq = src.transformed(by: CGAffineTransform(translationX: -e.minX, y: -e.minY)
      .concatenating(CGAffineTransform(scaleX: CGFloat(inputSize) / e.width, y: CGFloat(inputSize) / e.height)))
    var pb: CVPixelBuffer?
    CVPixelBufferCreate(nil, inputSize, inputSize, kCVPixelFormatType_32BGRA,
      [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pb)
    guard let pb else { throw DecodeException("Cannot allocate the mask input") }
    Pipeline.context.render(sq, to: pb, bounds: CGRect(x: 0, y: 0, width: inputSize, height: inputSize), colorSpace: Pipeline.sRGB)

    let out = try model.prediction(from: MLDictionaryFeatureProvider(dictionary: ["image": MLFeatureValue(pixelBuffer: pb)]))
    guard let a = out.featureValue(for: "image_embedding"), let s0 = out.featureValue(for: "feats_s0"), let s1 = out.featureValue(for: "feats_s1")
    else { throw DecodeException("Unexpected image encoder output") }
    func copy(_ f: MLFeatureValue) throws -> MLFeatureValue {
      guard let m = f.multiArrayValue else { throw DecodeException("Unexpected image encoder output") }
      // Output arrays can be IOSurface-backed (read garbage via dataPointer); copy the whole strided span with the scoped accessor.
      let bytes = m.strides[0].intValue * m.shape[0].intValue * (m.dataType == .float16 ? 2 : 4)
      let buf = UnsafeMutableRawPointer.allocate(byteCount: bytes, alignment: 64)
      m.withUnsafeBytes { src in _ = memcpy(buf, src.baseAddress!, min(bytes, src.count)) }
      let c = try MLMultiArray(dataPointer: buf, shape: m.shape, dataType: m.dataType, strides: m.strides, deallocator: { $0.deallocate() })
      return MLFeatureValue(multiArray: c)
    }
    let emb = Embedding(key: k, owner: out, image: try copy(a), s0: try copy(s0), s1: try copy(s1))
    lock.lock()
    embeddings.insert(emb, at: 0)
    if embeddings.count > 2 { embeddings.removeLast() }
    lock.unlock()
    return emb
  }

  // MARK: prompt decoder

  static func promptKey(_ url: URL, _ prompts: [MaskPromptValue]) -> String {
    key(url) + "|" + prompts.map { String(format: "%.4f,%.4f,%d", $0.x, $0.y, $0.positive ? 1 : 0) }.joined(separator: ";")
  }

  static func promptMask(_ url: URL, _ prompts: [MaskPromptValue]) throws -> PromptMask? {
    let ps = Array(prompts.prefix(maxPrompts))
    guard ps.contains(where: { $0.positive }) else { return nil }
    let k = promptKey(url, ps)
    lock.lock()
    let hit = masks.first { $0.key == k }
    lock.unlock()
    if let hit { return hit }

    let emb = try embedding(url)
    let pe = try ModelStore.model(modelId, promptName)
    let md = try ModelStore.model(modelId, decoderName)
    func input(_ m: MLModel, _ name: String) throws -> MLMultiArrayDataType {
      guard let t = m.modelDescription.inputDescriptionsByName[name]?.multiArrayConstraint?.dataType else { throw DecodeException("Model input \(name) missing") }
      return t
    }
    let n = ps.count
    let points = try MLMultiArray(shape: [1, NSNumber(value: n), 2], dataType: try input(pe, "points"))
    let labels = try MLMultiArray(shape: [1, NSNumber(value: n)], dataType: try input(pe, "labels"))
    for (i, p) in ps.enumerated() {
      points[[0, i, 0] as [NSNumber]] = NSNumber(value: p.x.clamped(0, 1) * Double(inputSize))
      points[[0, i, 1] as [NSNumber]] = NSNumber(value: p.y.clamped(0, 1) * Double(inputSize))
      labels[[0, i] as [NSNumber]] = NSNumber(value: p.positive ? 1 : 0)
    }
    let pOut = try pe.prediction(from: MLDictionaryFeatureProvider(dictionary: ["points": MLFeatureValue(multiArray: points), "labels": MLFeatureValue(multiArray: labels)]))
    guard let sparse = pOut.featureValue(for: "sparse_embeddings"), let dense = pOut.featureValue(for: "dense_embeddings") else {
      throw DecodeException("Unexpected prompt encoder output")
    }
    let dOut = try md.prediction(from: MLDictionaryFeatureProvider(dictionary: [
      "image_embedding": emb.image, "feats_s0": emb.s0, "feats_s1": emb.s1, "sparse_embedding": sparse, "dense_embedding": dense,
    ]))
    guard let sc = dOut.featureValue(for: "scores")?.multiArrayValue, let lr = dOut.featureValue(for: "low_res_masks")?.multiArrayValue else {
      throw DecodeException("Unexpected mask decoder output")
    }
    // Three candidates (sub-part, part, whole). Highest predicted score wins, unless it is a speck (< 0.2 % of the frame):
    // SAM is happily confident about grain-sized blobs on textured surfaces, so specks only win when nothing bigger exists.
    let n2 = lowRes
    let st = lr.strides.map { $0.intValue }
    let read: (Int) -> Float = lr.dataType == .float16
      ? { i in lr.withUnsafeBufferPointer(ofType: Float16.self) { p in Float(p[i]) } }
      : { i in lr.withUnsafeBufferPointer(ofType: Float.self) { p in p[i] } }
    let cands: [(score: Float, logits: [Float], area: Int)] = (0..<min(sc.count, 3)).map { c in
      var l = [Float](repeating: 0, count: n2 * n2)
      var area = 0
      for y in 0..<n2 { for x in 0..<n2 {
        let v = read(c * st[1] + y * st[2] + x * st[3])
        l[y * n2 + x] = v
        if v > 0 { area += 1 }
      } }
      return (sc[c].floatValue, l, area)
    }
    let minArea = n2 * n2 / 500
    let pool = cands.filter { $0.area >= minArea }
    guard let best = pool.max(by: { $0.score < $1.score }) ?? cands.max(by: { $0.area < $1.area }) else { return nil }
    let logits = best.logits
    let m = PromptMask(key: k, logits: logits)
    lock.lock()
    masks.insert(m, at: 0)
    if masks.count > 24 { masks.removeLast() }
    lock.unlock()
    return m
  }

  // MARK: rendering

  /// Soft alpha (red = green = blue) over `extent`: logits bilinear-upsampled, so the edge keeps sub-pixel position, then a short ramp.
  static func alpha(_ m: PromptMask, extent e: CGRect) -> CIImage {
    let n = CGFloat(lowRes)
    var a = m.image.samplingLinear().transformed(by: CGAffineTransform(scaleX: e.width / n, y: e.height / n)
      .concatenating(CGAffineTransform(translationX: e.minX, y: e.minY)))
    a = a.clampedToExtent().cropped(to: e)
    a = Effects.matrix(a, r: [0.9, 0, 0, 0], g: [0.9, 0, 0, 0], b: [0.9, 0, 0, 0], bias: [0.5, 0.5, 0.5, 0])
    let clamp = CIFilter.colorClamp()
    clamp.inputImage = a
    clamp.minComponents = CIVector(x: 0, y: 0, z: 0, w: 0)
    clamp.maxComponents = CIVector(x: 1, y: 1, z: 1, w: 1)
    return clamp.outputImage ?? a
  }

  /// Applies every recipe mask in order: adjust the image, blend by the (inverted, feathered) mask. Masks whose model is missing are skipped.
  static func apply(_ list: [MaskValue], to input: CIImage, url: URL) -> CIImage {
    var img = input
    let e = input.extent
    let ref = Double(min(e.width, e.height))
    for m in list {
      let a = m.adjust
      if a.exposure == 0 && a.contrast == 0 && a.clarity == 0 && a.saturation == 0 && a.temperature == 0 { continue }
      guard let pm = try? promptMask(url, m.prompts) else { continue }
      var alpha = Self.alpha(pm, extent: e)
      if m.invert { alpha = Effects.matrix(alpha, r: [-1, 0, 0, 0], g: [-1, 0, 0, 0], b: [-1, 0, 0, 0], bias: [1, 1, 1, 0]) }
      if m.feather > 0 { alpha = Effects.blur(alpha, radius: m.feather / 100 * 0.02 * ref) }
      img = Effects.blend(Effects.localAdjust(img, a, ref: ref), over: img, mask: alpha)
    }
    return img
  }

  // MARK: JS entry points

  static func encode(src: String) throws {
    let url = Source.url(from: src)
    try Source.withAccess(url) { _ = try embedding(url) }
  }

  /// Grayscale PNG (<= 768 px) of the mask for these prompts plus its box; nil if the prompts select nothing.
  static func file(src: String, prompts: [MaskPromptValue]) throws -> [String: Any]? {
    let url = Source.url(from: src)
    return try Source.withAccess(url) {
      guard let pm = try promptMask(url, prompts), pm.box != nil else { return nil }
      let size = Source.pixelSize(url) ?? CGSize(width: 4, height: 3)
      let s = 768 / Double(max(size.width, size.height))
      let w = max(1, Int((Double(size.width) * s).rounded())), h = max(1, Int((Double(size.height) * s).rounded()))
      let ext = CGRect(x: 0, y: 0, width: w, height: h)
      var bytes = [UInt8](repeating: 0, count: w * h)
      bytes.withUnsafeMutableBytes {
        Pipeline.context.render(alpha(pm, extent: ext), toBitmap: $0.baseAddress!, rowBytes: w, bounds: ext, format: .R8, colorSpace: nil)
      }
      return try Subject.pngFile(MaskEntry(w: w, h: h, bytes: bytes, box: pm.box!), maxDimension: 768)
    }
  }
}
