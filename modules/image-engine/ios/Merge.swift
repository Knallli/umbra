import CoreImage
import CoreImage.CIFilterBuiltins
import ImageIO
import UniformTypeIdentifiers
import Vision
import simd

/// HDR merge and focus stacking of a frame series (ADR 0014). Frames are decoded linear with extended range, aligned to the
/// reference on small proxies, then folded into one running accumulator frame by frame, so memory stays at a few full-size
/// half-float buffers however many frames there are. Runs on its own queue (`Merge.queue`), never on the editor's.
enum Merge {
  static let queue = DispatchQueue(label: "de.rahns.umbra.image-engine.merge", qos: .userInitiated)
  static let proxyLong = 1024.0
  static let linear = Source.linearSpace

  private static let lock = NSLock()
  private static var cancelled = false
  private static var running = false
  /// Only counts while a merge runs, so a late tap cannot poison the next one; the JS side also checks its own flag when the call returns.
  static func cancel() { lock.lock(); if running { cancelled = true }; lock.unlock() }
  private static func check() throws {
    lock.lock(); let c = cancelled; lock.unlock()
    if c { throw CancelledException("Cancelled") }
  }

  // MARK: kernels

  static let source = """
  #include <CoreImage/CoreImage.h>

  float oetfM(float x) { return x <= 0.0031308 ? 12.92 * x : 1.055 * pow(x, 1.0 / 2.4) - 0.055; }

  // gamma-encoded luminance as gray
  [[ stitchable ]] float4 mgLuma(coreimage::sample_t s) {
    float y = oetfM(clamp(dot(s.rgb, float3(0.2126, 0.7152, 0.0722)), 0.0, 1.0));
    return float4(y, y, y, 1.0);
  }

  // Accumulator = (sum of w * value in reference exposure, sum of w). Weight: hat on the frame's own value (low near black and
  // near the sensor clip level), zeroed where the exposure-normalised frame disagrees with the reference (moving subject),
  // unless the reference itself is clipped there (then the frame is the better witness).
  [[ stitchable ]] float4 mgHdrAcc(coreimage::sample_t acc, coreimage::sample_t f, coreimage::sample_t r, float g, float clip, float floorW) {
    float3 lw = float3(0.2126, 0.7152, 0.0722);
    float v = max(f.r, max(f.g, f.b)) / clip;
    float w = smoothstep(0.0, 0.2, v) * (1.0 - smoothstep(0.8, 0.97, v));
    float lf = dot(f.rgb, lw) * g, lr = dot(r.rgb, lw);
    float rel = abs(lf - lr) / (0.5 * (lf + lr) + 0.03 * clip);
    float refv = max(r.r, max(r.g, r.b)) / clip;
    float dg = refv > 0.9 ? 1.0 : 1.0 - smoothstep(0.35, 0.7, rel);
    w = max(w * dg, floorW);
    return float4(acc.rgb + f.rgb * g * w, acc.a + w);
  }

  // Focus weight from the smoothed gradient magnitude: cubic, capped so 15 frames stay inside half-float range.
  [[ stitchable ]] float4 mgFocusW(coreimage::sample_t s) {
    float u = min(s.r / 0.05, 8.0);
    float w = 0.001 + u * u * u;
    return float4(w, w, w, 1.0);
  }

  [[ stitchable ]] float4 mgFocusAcc(coreimage::sample_t acc, coreimage::sample_t c, coreimage::sample_t w) {
    float k = max(w.r, 0.001);
    return float4(acc.rgb + c.rgb * k, acc.a + k);
  }

  [[ stitchable ]] float4 mgDiv(coreimage::sample_t acc) {
    return float4(acc.rgb / max(acc.a, 1e-6), 1.0);
  }
  """

  static let kernels: [String: CIColorKernel] = {
    var out: [String: CIColorKernel] = [:]
    do {
      for k in try CIKernel.kernels(withMetalString: source) {
        if let c = k as? CIColorKernel { out[c.name] = c }
      }
    } catch {
      NSLog("[ImageEngine] merge kernel compile failed: \(error)")
    }
    return out
  }()

  static func kernel(_ name: String, _ args: [Any], _ extent: CGRect) throws -> CIImage {
    guard let out = kernels[name]?.apply(extent: extent, arguments: args) else { throw DecodeException("Merge kernel \(name) unavailable") }
    return out
  }

  // MARK: decode

  /// Linear, extended range, no tone boost (frames must scale with exposure), origin at 0,0. `scale` < 1 decodes at reduced size.
  static func decode(_ url: URL, scale: Double = 1, neutral: CGPoint? = nil) throws -> CIImage {
    guard FileManager.default.fileExists(atPath: url.path) else { throw DecodeException("File missing: \(url.lastPathComponent)") }
    var img: CIImage
    if Source.isRaw(url) {
      guard let f = CIRAWFilter(imageURL: url) else { throw DecodeException("Cannot open RAW file \(url.lastPathComponent)") }
      let wanted: [CIRAWDecoderVersion] = Source.isDng(url) ? [.version9DNG] : [.version9]
      if let v = wanted.first(where: { f.supportedDecoderVersions.contains($0) }) { f.decoderVersion = v }
      // no highlight recovery: it invents values above the true clip level, which the weights rely on
      if #available(iOS 26.0, *), f.isHighlightRecoverySupported { f.isHighlightRecoveryEnabled = false }
      if let neutral { f.neutralChromaticity = neutral } // the reference's white balance, so an auto-WB bracket stays consistent
      if f.isLensCorrectionSupported { f.isLensCorrectionEnabled = true }
      f.boostAmount = 0
      f.extendedDynamicRangeAmount = 1
      if scale < 1 { f.scaleFactor = Float(scale) }
      guard let out = f.outputImage else { throw DecodeException("RAW decode failed") }
      img = out
    } else {
      guard let out = CIImage(contentsOf: url, options: [.applyOrientationProperty: true]) else { throw DecodeException("Cannot decode image \(url.lastPathComponent)") }
      img = out
      if scale < 1 {
        let f = CIFilter.lanczosScaleTransform()
        f.inputImage = img
        f.scale = Float(scale)
        f.aspectRatio = 1
        img = f.outputImage ?? img
      }
    }
    let e = img.extent
    return e.origin == .zero ? img : img.transformed(by: CGAffineTransform(translationX: -e.minX, y: -e.minY))
  }

  /// As-shot white point of a RAW file (nil for other files).
  static func asShot(_ url: URL) -> CGPoint? {
    Source.isRaw(url) ? CIRAWFilter(imageURL: url)?.neutralChromaticity : nil
  }

  struct Proxy {
    let w: Int, h: Int
    let rgba: [Float] // linear, the frame's own exposure
    var luma: [Float] { (0..<(w * h)).map { 0.2126 * rgba[$0 * 4] + 0.7152 * rgba[$0 * 4 + 1] + 0.0722 * rgba[$0 * 4 + 2] } }
  }

  static func render(_ img: CIImage) -> Proxy {
    let r = img.extent.integral // buffer and render bounds must agree: a reduced decode can have a fractional extent
    let w = Int(r.width), h = Int(r.height)
    var px = [Float](repeating: 0, count: w * h * 4)
    px.withUnsafeMutableBytes { Pipeline.context.render(img, toBitmap: $0.baseAddress!, rowBytes: w * 16, bounds: r, format: .RGBAf, colorSpace: linear) }
    return Proxy(w: w, h: h, rgba: px)
  }

  /// Exposure relative to other frames of the series: t * ISO / N^2 (nil without a shutter time).
  static func exposure(_ url: URL) -> Double? {
    guard let exif = Source.properties(url)?[kCGImagePropertyExifDictionary] as? [CFString: Any],
      let t = exif[kCGImagePropertyExifExposureTime] as? Double, t > 0 else { return nil }
    let iso = Double((exif[kCGImagePropertyExifISOSpeedRatings] as? [Int])?.first ?? 100)
    let n = (exif[kCGImagePropertyExifFNumber] as? Double) ?? 1
    return t * iso / (n * n)
  }

  /// Sensor clip level in decoder units: the 99.99th percentile of the brightest channel, over all frames.
  static func clipLevel(_ proxies: [Proxy]) -> Float {
    let top = proxies.map { p -> Float in
      let m = (0..<(p.w * p.h)).map { max(p.rgba[$0 * 4], p.rgba[$0 * 4 + 1], p.rgba[$0 * 4 + 2]) }.sorted()
      return m[min(m.count - 1, Int(Double(m.count) * 0.9999))]
    }
    return max(top.max() ?? 1, 0.5)
  }

  /// Median ratio ref / (frame * g0) over pixels that are well exposed in both: corrects the metadata gain for
  /// aperture/ISO rounding and the lens's real transmission.
  static func refinedGain(_ g0: Double, frame: [Float], ref: [Float], clip: Float, bounded: Bool) -> Double {
    var ratios: [Float] = []
    let lo = 0.03 * clip, hi = 0.6 * clip
    for i in 0..<frame.count {
      let f = frame[i] * Float(g0), r = ref[i]
      if f > lo, f < hi, r > lo, r < hi, frame[i] < 0.8 * clip { ratios.append(r / f) } // not clipped in its own exposure
    }
    guard ratios.count > frame.count / 100 else { return g0 }
    ratios.sort()
    let m = Double(ratios[ratios.count / 2])
    return g0 * (bounded ? m.clamped(0.5, 2) : m)
  }

  // MARK: alignment

  static func plausible(_ m: simd_float3x3, _ size: CGSize) -> Bool {
    let w = Float(size.width), h = Float(size.height), long = max(w, h)
    for c in [SIMD3<Float>(0, 0, 1), SIMD3(w, 0, 1), SIMD3(w, h, 1), SIMD3(0, h, 1)] {
      let v = m * c
      guard v.z > 0.5, hypot(v.x / v.z - c.x, v.y / v.z - c.y) < 0.15 * long else { return false }
    }
    let det = m.columns.0.x * m.columns.1.y - m.columns.1.x * m.columns.0.y
    return det > 0.7 && det < 1.4
  }

  /// Matrix (proxy pixels, y up) that carries the floating frame onto the reference. Vision's warp transform goes the other way
  /// round (reference -> floating), its translation likewise. Homography first, translation, then identity.
  static func register(_ floating: CIImage, to ref: CIImage, size: CGSize) -> simd_float3x3 {
    let handler = VNSequenceRequestHandler()
    let hom = VNHomographicImageRegistrationRequest(targetedCIImage: ref, options: [:])
    if (try? handler.perform([hom], on: floating)) != nil, let o = hom.results?.first as? VNImageHomographicAlignmentObservation {
      let m = o.warpTransform.inverse
      if plausible(m, size) { return m }
    }
    let tr = VNTranslationalImageRegistrationRequest(targetedCIImage: ref, options: [:])
    if (try? handler.perform([tr], on: floating)) != nil, let o = tr.results?.first as? VNImageTranslationAlignmentObservation {
      let t = o.alignmentTransform.inverted()
      let m = simd_float3x3(columns: (SIMD3(1, 0, 0), SIMD3(0, 1, 0), SIMD3(Float(t.tx), Float(t.ty), 1)))
      if plausible(m, size) { return m }
    }
    return matrix_identity_float3x3
  }

  /// Proxy-space matrix -> full-resolution pixel space.
  static func scaled(_ m: simd_float3x3, by s: Float) -> simd_float3x3 {
    let S = simd_float3x3(diagonal: SIMD3(s, s, 1))
    return S.inverse * m * S
  }

  static func warp(_ img: CIImage, _ m: simd_float3x3) -> CIImage {
    if m == matrix_identity_float3x3 { return img }
    let e = img.extent
    func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
      let v = m * SIMD3(Float(x), Float(y), 1)
      return CGPoint(x: CGFloat(v.x / v.z), y: CGFloat(v.y / v.z))
    }
    let f = CIFilter.perspectiveTransformWithExtent()
    f.inputImage = img.clampedToExtent() // edge pixels instead of transparent borders
    f.extent = e
    f.topLeft = p(e.minX, e.maxY)
    f.topRight = p(e.maxX, e.maxY)
    f.bottomRight = p(e.maxX, e.minY)
    f.bottomLeft = p(e.minX, e.minY)
    return (f.outputImage ?? img).cropped(to: e)
  }

  // MARK: accumulate

  /// Renders into a half-float bitmap without colour management, so the weight sum in alpha survives untouched.
  static func bake(_ img: CIImage) -> CIImage {
    let r = img.extent.integral
    let w = Int(r.width), h = Int(r.height), rb = w * 8
    let data = NSMutableData(length: rb * h)!
    Pipeline.context.render(img, toBitmap: data.mutableBytes, rowBytes: rb, bounds: r, format: .RGBAh, colorSpace: nil)
    return CIImage(bitmapData: data as Data, bytesPerRow: rb, size: r.size, format: .RGBAh, colorSpace: nil)
  }

  static func gauss(_ img: CIImage, sigma: Double) -> CIImage {
    let f = CIFilter.gaussianBlur()
    f.inputImage = img.clampedToExtent()
    f.radius = Float(sigma)
    return (f.outputImage ?? img).cropped(to: img.extent)
  }

  /// Sharpness weight map of a frame: gradient energy of the encoded luminance, smoothed, then snapped to the frame's own edges.
  static func focusWeight(_ frame: CIImage) throws -> CIImage {
    let e = frame.extent
    let long = Double(max(e.width, e.height))
    let y = try kernel("mgLuma", [frame], e)
    let edges = CIFilter.edges()
    edges.inputImage = y.clampedToExtent()
    edges.intensity = 1
    let grad = (edges.outputImage ?? y).cropped(to: e)
    let w = try kernel("mgFocusW", [gauss(grad, sigma: max(2, long / 1500))], e)
    return Kernels.guided(w, guide: y, radius: max(8, long / 700), eps: 0.002)
  }

  // MARK: run

  static func run(srcs: [String], mode: String, out: String, progress: @escaping (Double) -> Void) throws -> [String: Any] {
    let hdr = mode == "hdr"
    guard hdr || mode == "focus" else { throw DecodeException("Unknown merge mode \(mode)") }
    guard srcs.count >= 2, srcs.count <= (hdr ? 9 : 15) else { throw DecodeException("A merge needs 2 to \(hdr ? 9 : 15) frames") }
    let urls = srcs.map(Source.url(from:))
    let dest = Source.url(from: out)
    guard !FileManager.default.fileExists(atPath: dest.path), !urls.contains(dest) else { throw IoException("Destination exists: \(dest.lastPathComponent)") }
    if hdr, !urls.allSatisfy(Source.isRaw) { throw DecodeException("HDR merge needs RAW frames") }
    lock.lock(); running = true; lock.unlock()
    defer { lock.lock(); running = false; cancelled = false; lock.unlock() }
    do {
      try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
    } catch {
      throw IoException("Cannot prepare destination: \(error.localizedDescription)")
    }
    var last = -1.0
    let report: (Double) -> Void = { f in
      if f - last >= 0.01 || f >= 1 { last = f; progress(f) }
    }
    do {
      let result = try merge(urls, hdr: hdr, dest: dest, report)
      report(1)
      return result
    } catch {
      try? FileManager.default.removeItem(at: dest)
      throw error
    }
  }

  private static func merge(_ urls: [URL], hdr: Bool, dest: URL, _ report: (Double) -> Void) throws -> [String: Any] {
    let n = urls.count
    // 1. proxies: alignment and exposure statistics (first 20 % of the progress)
    let sizes = try urls.map { try decode($0).extent.size } // lazy graph, only the extent is read
    let size = sizes[0]
    guard sizes.allSatisfy({ $0 == size }) else { throw DecodeException("The frames differ in size") }
    let s = proxyLong / Double(max(size.width, size.height))
    let metaE = urls.map(exposure)
    let bounded = hdr && !metaE.contains { $0 == nil }
    var ref = 0
    var e = [Double](repeating: 1, count: n)
    if hdr {
      if bounded {
        e = metaE.map { $0! }
      } else { // no shutter times: order by the brightness of default-white-balance proxies
        for (i, u) in urls.enumerated() {
          try check()
          let l = render(try decode(u, scale: s)).luma
          e[i] = Double(l.reduce(0, +)) / Double(max(l.count, 1))
        }
      }
      ref = (0..<n).sorted { e[$0] < e[$1] }[n / 2]
    }
    let neutral = asShot(urls[ref])
    var proxies: [Proxy] = []
    for (i, u) in urls.enumerated() {
      try check()
      try autoreleasepool { proxies.append(render(try decode(u, scale: s, neutral: neutral))) }
      report(0.1 * Double(i + 1) / Double(n))
    }
    let pw = Double(proxies[0].w) / Double(size.width) // effective proxy scale
    let psize = CGSize(width: proxies[0].w, height: proxies[0].h)
    guard proxies.allSatisfy({ $0.w == proxies[0].w && $0.h == proxies[0].h }) else { throw DecodeException("The frames differ in size") }

    let clip = clipLevel(proxies)
    let lumas = proxies.map { $0.luma }
    var gains = [Double](repeating: 1, count: n)
    var order = Array(0..<n)
    if hdr {
      order = (0..<n).sorted { e[$0] < e[$1] }
      for i in 0..<n { gains[i] = e[ref] / e[i] }
    }

    // registration images: exposure-normalised and gamma-encoded, so Vision sees the same brightness in every frame
    func regImage(_ i: Int) -> CIImage {
      var px = proxies[i].rgba
      let g = Float(gains[i])
      for j in 0..<(px.count / 4) {
        let l = (0.2126 * px[j * 4] + 0.7152 * px[j * 4 + 1] + 0.0722 * px[j * 4 + 2]) * g / clip
        let v = pow(min(max(l, 0), 1), 1 / 2.2)
        px[j * 4] = v; px[j * 4 + 1] = v; px[j * 4 + 2] = v; px[j * 4 + 3] = 1
      }
      return CIImage(bitmapData: Data(bytes: px, count: px.count * 4), bytesPerRow: proxies[i].w * 16, size: psize, format: .RGBAf, colorSpace: nil)
    }
    let refReg = regImage(ref)
    var small = [simd_float3x3](repeating: matrix_identity_float3x3, count: n) // proxy pixels
    var matrices = small // full-resolution pixels
    for i in 0..<n where i != ref {
      try check()
      autoreleasepool {
        small[i] = register(regImage(i), to: refReg, size: psize)
        matrices[i] = scaled(small[i], by: Float(pw))
      }
      NSLog("[Merge] frame \(i) -> \(ref): \(small[i].columns.2)")
    }
    if hdr {
      // refine the metadata gains on the aligned proxies (a shift of a few pixels would bias the ratio)
      for i in 0..<n where i != ref {
        autoreleasepool {
          let img = CIImage(bitmapData: Data(bytes: proxies[i].rgba, count: proxies[i].rgba.count * 4), bytesPerRow: proxies[i].w * 16, size: psize, format: .RGBAf, colorSpace: nil)
          let l = render(warp(img, small[i])).luma
          gains[i] = refinedGain(gains[i], frame: l, ref: lumas[ref], clip: clip, bounded: bounded)
        }
      }
      NSLog("[Merge] hdr ref=\(ref) clip=\(clip) gains=\(gains)")
    }
    report(0.2)

    // 2. fold the frames into the accumulator (20 % .. 90 %)
    let extent = CGRect(origin: .zero, size: size)
    var acc = CIImage(color: .clear).cropped(to: extent)
    let refImg: CIImage? = hdr ? Source.materialize(try decode(urls[ref], neutral: neutral)) : nil // read by every step for the ghost test
    let sequence = hdr ? [ref] + order.filter { $0 != ref } : order // reference first
    for (k, i) in sequence.enumerated() {
      try check()
      // the pool frees the previous accumulator, the decoded frame and their render buffers before the next step
      try autoreleasepool {
        let aligned = i == ref ? try decode(urls[i], neutral: neutral) : warp(try decode(urls[i], neutral: neutral), matrices[i])
        let next: CIImage
        if hdr {
          let f = i == ref ? refImg! : aligned
          next = try kernel("mgHdrAcc", [acc, f, refImg!, Float(gains[i]), clip, i == ref ? Float(0.02) : Float(1e-4)], extent)
        } else {
          let frame = Source.materialize(aligned) // used for the weights and for the colour
          next = try kernel("mgFocusAcc", [acc, frame, try focusWeight(frame)], extent)
        }
        acc = bake(next)
      }
      report(0.2 + 0.7 * Double(k + 1) / Double(n))
    }

    // 3. normalise and write
    try check()
    let result = try kernel("mgDiv", [acc], extent)
    guard let cg = Pipeline.context.createCGImage(result, from: extent, format: .RGBAh, colorSpace: linear) else { throw EncodeException("Rendering failed") }
    try write(cg, referenceFrom: urls[hdr ? ref : 0], to: dest)
    return ["uri": dest.absoluteString, "width": cg.width, "height": cg.height]
  }

  /// 16-bit half-float TIFF in extended linear sRGB (values above 1 survive), LZW, with the reference frame's EXIF/GPS.
  static func write(_ cg: CGImage, referenceFrom ref: URL, to dest: URL) throws {
    guard let out = CGImageDestinationCreateWithURL(dest as CFURL, UTType.tiff.identifier as CFString, 1, nil) else {
      throw IoException("Cannot open destination \(dest.lastPathComponent)")
    }
    var props = Pipeline.metadataProperties(ref)
    var tiff = (props[kCGImagePropertyTIFFDictionary] as? [CFString: Any]) ?? [:]
    tiff[kCGImagePropertyTIFFCompression] = 5 // LZW
    props[kCGImagePropertyTIFFDictionary] = tiff
    CGImageDestinationAddImage(out, cg, props as CFDictionary)
    guard CGImageDestinationFinalize(out) else { throw EncodeException("Encoding failed") }
  }
}
