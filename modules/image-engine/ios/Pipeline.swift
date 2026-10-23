import CoreImage
import CoreImage.CIFilterBuiltins
import ImageIO
import UniformTypeIdentifiers

enum Pipeline {
  // Metal-backed, shared. Intermediate caching off: full-res a6700 frames are 24 MP.
  static let context = CIContext(options: [.cacheIntermediates: false])

  static let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
  static let displayP3 = CGColorSpace(name: CGColorSpace.displayP3)!

  // MARK: render

  static func render(src: String, recipe: RecipeValue?, opts: RenderOptions) throws -> String {
    let srcUrl = Source.url(from: src)
    return try Source.withAccess(srcUrl) {
      var image = try Source.decode(srcUrl, maxDimension: opts.maxDimension)
      if let r = recipe { image = apply(r, to: image) }
      image = resize(image, maxDimension: opts.maxDimension)
      return try encode(image, from: srcUrl, opts: opts)
    }
  }

  static func apply(_ r: RecipeValue, to input: CIImage) -> CIImage {
    var img = input

    if r.exposure != 0 {
      let f = CIFilter.exposureAdjust()
      f.inputImage = img
      f.ev = Float(r.exposure)
      img = f.outputImage ?? img
    }

    if r.temperature != 0 || r.tint != 0 {
      // Verified empirically: target < neutral warms the image; target tint y > 0 goes green.
      let f = CIFilter.temperatureAndTint()
      f.inputImage = img
      f.neutral = CIVector(x: 6500, y: 0)
      f.targetNeutral = CIVector(x: 6500 - r.temperature * 30, y: -r.tint)
      img = f.outputImage ?? img
    }

    if r.shadows != 0 || r.highlights < 0 {
      let f = CIFilter.highlightShadowAdjust()
      f.inputImage = img
      f.shadowAmount = Float(r.shadows / 100)
      f.highlightAmount = Float(r.highlights < 0 ? 1 + r.highlights / 100 : 1)
      img = f.outputImage ?? img
    }

    if let lut = toneLUT(r) {
      let f = CIFilter.colorCurves()
      f.inputImage = img
      f.curvesData = lut
      f.curvesDomain = CIVector(x: 0, y: 1)
      // Curve values are interpreted as gamma-encoded sRGB so the 0.5 pivot is perceptual mid-grey.
      f.colorSpace = sRGB
      img = f.outputImage ?? img
    }

    if let cube = hslCube(r.hsl) {
      let f = CIFilter.colorCubeWithColorSpace()
      f.inputImage = img
      f.cubeDimension = 32
      f.cubeData = cube
      f.colorSpace = sRGB
      img = f.outputImage ?? img
    }

    if r.vibrance != 0 {
      let f = CIFilter.vibrance()
      f.inputImage = img
      f.amount = Float(r.vibrance / 100)
      img = f.outputImage ?? img
    }

    if r.saturation != 0 {
      let f = CIFilter.colorControls()
      f.inputImage = img
      f.saturation = Float(1 + r.saturation / 100)
      img = f.outputImage ?? img
    }

    if let c = r.crop { img = geometry(c, img) }
    return img
  }

  // MARK: tone LUT

  /// 256 RGB float triples combining whites, blacks, positive highlights, contrast and the user curve. Nil if identity.
  static func toneLUT(_ r: RecipeValue) -> Data? {
    let userCurve = r.curve.filter { $0.count == 2 }.sorted { $0[0] < $1[0] }
    let curveIsIdentity = userCurve.allSatisfy { abs($0[0] - $0[1]) < 1e-4 }
    if r.whites == 0 && r.blacks == 0 && r.contrast == 0 && r.highlights <= 0 && curveIsIdentity { return nil }

    let spline = curveIsIdentity ? nil : MonotoneCubic(points: userCurve.map { ($0[0], $0[1]) })
    let k = r.contrast / 100
    var floats = [Float]()
    floats.reserveCapacity(256 * 3)
    for i in 0..<256 {
      let x = Double(i) / 255
      var y = x
      y += r.whites / 100 * 0.15 * x * x * x              // whites: top end
      y += r.highlights.clamped(0, 100) / 100 * 0.1 * x * x * x // mild positive-highlights boost
      y += r.blacks / 100 * 0.15 * pow(1 - x, 3)          // blacks: bottom end
      y = y.clamped(0, 1)
      y += k * (y * y * (3 - 2 * y) - y)                  // S-curve (smoothstep) blended by contrast
      y = y.clamped(0, 1)
      if let spline { y = spline.value(at: y).clamped(0, 1) }
      let f = Float(y)
      floats.append(contentsOf: [f, f, f])
    }
    return floats.withUnsafeBufferPointer { Data(buffer: $0) }
  }

  // MARK: HSL cube

  static let bandOrder = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"]
  static let bandCenters: [Double] = [0, 30, 60, 120, 180, 240, 270, 300]

  /// 32^3 RGBA float cube (red fastest). Nil if every HSL value is zero.
  static func hslCube(_ hsl: [String: HslValue]) -> Data? {
    let bands = bandOrder.map { hsl[$0] ?? HslValue() }
    if bands.allSatisfy({ $0.h == 0 && $0.s == 0 && $0.l == 0 }) { return nil }

    let n = 32
    var data = [Float]()
    data.reserveCapacity(n * n * n * 4)
    for b in 0..<n {
      for g in 0..<n {
        for r in 0..<n {
          let rgb = (Double(r) / 31, Double(g) / 31, Double(b) / 31)
          var (h, s, l) = rgbToHsl(rgb.0, rgb.1, rgb.2)
          let (dh, ds, dl) = bandAdjustment(hue: h, bands)
          h = (h + dh * 30 / 100).truncatingRemainder(dividingBy: 360)
          if h < 0 { h += 360 }
          s = (s * (1 + ds / 100)).clamped(0, 1)
          l = (l + dl / 100 * 0.3 * s).clamped(0, 1)
          let o = hslToRgb(h, s, l)
          data.append(contentsOf: [Float(o.0), Float(o.1), Float(o.2), 1])
        }
      }
    }
    return data.withUnsafeBufferPointer { Data(buffer: $0) }
  }

  /// Cosine-weighted blend of the two band centres surrounding `hue`.
  static func bandAdjustment(hue: Double, _ bands: [HslValue]) -> (Double, Double, Double) {
    var i = bandCenters.lastIndex { $0 <= hue } ?? 0
    let lo = bandCenters[i]
    let j = (i + 1) % bandCenters.count
    let hi = j == 0 ? 360 : bandCenters[j]
    let t = ((hue - lo) / (hi - lo)).clamped(0, 1)
    let w = (1 - cos(Double.pi * t)) / 2
    i = i % bandCenters.count
    let a = bands[i], b = bands[j]
    return (a.h * (1 - w) + b.h * w, a.s * (1 - w) + b.s * w, a.l * (1 - w) + b.l * w)
  }

  static func rgbToHsl(_ r: Double, _ g: Double, _ b: Double) -> (Double, Double, Double) {
    let mx = max(r, g, b), mn = min(r, g, b), d = mx - mn
    let l = (mx + mn) / 2
    if d < 1e-9 { return (0, 0, l) }
    let s = d / (1 - abs(2 * l - 1))
    var h: Double
    if mx == r { h = ((g - b) / d).truncatingRemainder(dividingBy: 6) }
    else if mx == g { h = (b - r) / d + 2 }
    else { h = (r - g) / d + 4 }
    h *= 60
    if h < 0 { h += 360 }
    return (h, s.clamped(0, 1), l)
  }

  static func hslToRgb(_ h: Double, _ s: Double, _ l: Double) -> (Double, Double, Double) {
    let c = (1 - abs(2 * l - 1)) * s
    let x = c * (1 - abs((h / 60).truncatingRemainder(dividingBy: 2) - 1))
    let m = l - c / 2
    let (r, g, b): (Double, Double, Double)
    switch h {
    case ..<60: (r, g, b) = (c, x, 0)
    case ..<120: (r, g, b) = (x, c, 0)
    case ..<180: (r, g, b) = (0, c, x)
    case ..<240: (r, g, b) = (0, x, c)
    case ..<300: (r, g, b) = (x, 0, c)
    default: (r, g, b) = (c, 0, x)
    }
    return (r + m, g + m, b + m)
  }

  // MARK: geometry

  /// Straighten (positive angle = clockwise on screen), scale-to-fill crop so no empty corners, then the user crop.
  static func geometry(_ c: CropValue, _ input: CIImage) -> CIImage {
    var img = input
    let e = img.extent
    if c.angle != 0 {
      let theta = c.angle * .pi / 180
      let mid = CGPoint(x: e.midX, y: e.midY)
      let t = CGAffineTransform(translationX: mid.x, y: mid.y).rotated(by: -theta).translatedBy(x: -mid.x, y: -mid.y)
      img = img.transformed(by: t)
      // Largest axis-aligned rect of the same aspect inside the rotated frame.
      let a = abs(theta), ratio = max(e.width / e.height, e.height / e.width)
      let f = 1 / (cos(a) + sin(a) * ratio)
      let w = e.width * f, h = e.height * f
      img = img.cropped(to: CGRect(x: mid.x - w / 2, y: mid.y - h / 2, width: w, height: h))
    }
    if c.x != 0 || c.y != 0 || c.w != 1 || c.h != 1 {
      let s = img.extent
      // Recipe y is top-left based; Core Image is bottom-left.
      let rect = CGRect(
        x: s.minX + c.x * s.width, y: s.minY + (1 - c.y - c.h) * s.height,
        width: c.w * s.width, height: c.h * s.height)
      img = img.cropped(to: rect.intersection(s))
    }
    return img
  }

  static func resize(_ input: CIImage, maxDimension: Double?) -> CIImage {
    var img = input
    let e = img.extent.integral
    img = img.cropped(to: e).transformed(by: CGAffineTransform(translationX: -e.minX, y: -e.minY))
    guard let maxDimension, maxDimension > 0 else { return img }
    let long = max(e.width, e.height)
    guard Double(long) > maxDimension else { return img }
    let f = CIFilter.lanczosScaleTransform()
    f.inputImage = img
    f.scale = Float(maxDimension / Double(long))
    f.aspectRatio = 1
    return (f.outputImage ?? img).cropped(to: (f.outputImage ?? img).extent.integral)
  }

  // MARK: encode

  static func encode(_ image: CIImage, from srcUrl: URL, opts: RenderOptions) throws -> String {
    let heif = opts.format == "heif"
    let cs = Source.isWideGamut(srcUrl) ? displayP3 : sRGB
    guard let cg = context.createCGImage(image, from: image.extent, format: .RGBA8, colorSpace: cs) else {
      throw EncodeException("Rendering failed")
    }

    let dest: URL
    do {
      if let d = opts.destUri {
        dest = Source.url(from: d)
      } else {
        let caches = try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        dest = caches.appendingPathComponent("image-engine/\(UUID().uuidString).\(heif ? "heic" : "jpg")")
      }
      try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
    } catch {
      throw IoException("Cannot prepare destination: \(error.localizedDescription)")
    }

    let type = (heif ? UTType.heic : UTType.jpeg).identifier as CFString
    guard let out = CGImageDestinationCreateWithURL(dest as CFURL, type, 1, nil) else {
      throw IoException("Cannot open destination \(dest.lastPathComponent)")
    }
    var props = metadataProperties(srcUrl)
    props[kCGImageDestinationLossyCompressionQuality] = (opts.quality ?? 0.9).clamped(0, 1)
    CGImageDestinationAddImage(out, cg, props as CFDictionary)
    guard CGImageDestinationFinalize(out) else { throw EncodeException("Encoding failed") }
    return dest.absoluteString
  }

  /// EXIF/TIFF/GPS from the source, orientation reset to up (pixels are already rotated).
  static func metadataProperties(_ srcUrl: URL) -> [CFString: Any] {
    guard let p = Source.properties(srcUrl) else { return [:] }
    var out: [CFString: Any] = [kCGImagePropertyOrientation: 1]
    if var exif = p[kCGImagePropertyExifDictionary] as? [CFString: Any] {
      exif[kCGImagePropertyExifPixelXDimension] = nil
      exif[kCGImagePropertyExifPixelYDimension] = nil
      out[kCGImagePropertyExifDictionary] = exif
    }
    var tiff = (p[kCGImagePropertyTIFFDictionary] as? [CFString: Any]) ?? [:]
    tiff[kCGImagePropertyTIFFOrientation] = 1
    out[kCGImagePropertyTIFFDictionary] = tiff
    if let gps = p[kCGImagePropertyGPSDictionary] { out[kCGImagePropertyGPSDictionary] = gps }
    return out
  }
}

// MARK: helpers

extension Comparable {
  func clamped(_ lo: Self, _ hi: Self) -> Self { min(max(self, lo), hi) }
}

/// Fritsch-Carlson monotone cubic interpolation through sorted points.
struct MonotoneCubic {
  let xs: [Double], ys: [Double]
  var m: [Double] = []

  init(points: [(Double, Double)]) {
    xs = points.map { $0.0 }
    ys = points.map { $0.1 }
    let n = xs.count
    guard n > 1 else { return }
    var d = [Double](repeating: 0, count: n - 1)
    for i in 0..<n - 1 { d[i] = (ys[i + 1] - ys[i]) / max(xs[i + 1] - xs[i], 1e-9) }
    m = [Double](repeating: 0, count: n)
    m[0] = d[0]
    m[n - 1] = d[n - 2]
    for i in 1..<max(n - 1, 1) { m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2 }
    for i in 0..<n - 1 {
      if d[i] == 0 { m[i] = 0; m[i + 1] = 0; continue }
      let a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b
      if s > 9 { let t = 3 / s.squareRoot(); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i] }
    }
  }

  func value(at x: Double) -> Double {
    guard xs.count > 1 else { return x }
    if x <= xs[0] { return ys[0] }
    if x >= xs[xs.count - 1] { return ys[ys.count - 1] }
    let i = xs.lastIndex { $0 <= x }!
    let h = xs[i + 1] - xs[i], t = (x - xs[i]) / h
    let t2 = t * t, t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i]
      + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1]
  }
}
