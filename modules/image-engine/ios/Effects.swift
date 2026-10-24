import CoreImage
import CoreImage.CIFilterBuiltins

/// Core Image building blocks for the render order in CONTRACTS §2. `ref` is the short side of the image the
/// effect runs on, so radii look the same at preview and export size.
enum Effects {
  // MARK: small helpers

  static func matrix(_ img: CIImage, r: [CGFloat], g: [CGFloat], b: [CGFloat], bias: [CGFloat] = [0, 0, 0, 0]) -> CIImage {
    let f = CIFilter.colorMatrix()
    f.inputImage = img
    f.rVector = CIVector(values: r, count: 4)
    f.gVector = CIVector(values: g, count: 4)
    f.bVector = CIVector(values: b, count: 4)
    f.aVector = CIVector(x: 0, y: 0, z: 0, w: 1)
    f.biasVector = CIVector(values: bias, count: 4)
    return f.outputImage ?? img
  }

  static func exposure(_ img: CIImage, ev: Double) -> CIImage {
    let f = CIFilter.exposureAdjust()
    f.inputImage = img
    f.ev = Float(ev)
    return f.outputImage ?? img
  }

  static func blur(_ img: CIImage, radius: Double) -> CIImage {
    let f = CIFilter.gaussianBlur()
    f.inputImage = img.clampedToExtent()
    f.radius = Float(radius)
    return (f.outputImage ?? img).cropped(to: img.extent)
  }

  /// `top` where mask is white, `bottom` elsewhere (mask: red channel).
  static func blend(_ top: CIImage, over bottom: CIImage, mask: CIImage) -> CIImage {
    let f = CIFilter.blendWithMask()
    f.inputImage = top
    f.backgroundImage = bottom
    f.maskImage = mask
    return f.outputImage ?? bottom
  }

  static func toEncoded(_ img: CIImage) -> CIImage {
    let f = CIFilter.linearToSRGBToneCurve()
    f.inputImage = img
    return f.outputImage ?? img
  }

  static func toLinear(_ img: CIImage) -> CIImage {
    let f = CIFilter.sRGBToneCurveToLinear()
    f.inputImage = img
    return f.outputImage ?? img
  }

  /// Gray image (r = g = b) of the luminance of an already gamma-encoded image.
  static func luma(_ enc: CIImage) -> CIImage {
    let w: [CGFloat] = [0.2126, 0.7152, 0.0722, 0]
    return matrix(enc, r: w, g: w, b: w)
  }

  /// Maps gamma-encoded luma (0..1) through a smooth 5-point curve, clamped 0..1: a soft per-pixel weight.
  static func weight(_ lumaEnc: CIImage, _ pts: [(CGFloat, CGFloat)]) -> CIImage {
    let f = CIFilter.toneCurve()
    f.inputImage = lumaEnc
    f.point0 = CGPoint(x: pts[0].0, y: pts[0].1)
    f.point1 = CGPoint(x: pts[1].0, y: pts[1].1)
    f.point2 = CGPoint(x: pts[2].0, y: pts[2].1)
    f.point3 = CGPoint(x: pts[3].0, y: pts[3].1)
    f.point4 = CGPoint(x: pts[4].0, y: pts[4].1)
    let c = CIFilter.colorClamp()
    c.inputImage = f.outputImage ?? lumaEnc
    return c.outputImage ?? lumaEnc
  }

  /// Colour noise reduction for decoders without the control (v9): blur the chroma, keep the luminance.
  static func colorNoise(_ img: CIImage, amount: Double, ref: Double) -> CIImage {
    guard amount > 0 else { return img }
    return Kernels.apply("chromaSmooth", [img, blur(img, radius: max(0.5, amount / 100 * 0.004 * ref))], extent: img.extent, fallback: img)
  }

  // MARK: highlights / shadows

  /// Luminance-masked gain: shadows lift or deepen the dark end, negative highlights pull the bright end (also > 1 on RAW) down.
  /// Positive highlights are a mild boost inside the tone LUT.
  static func highlightsShadows(_ img: CIImage, shadows: Double, highlights: Double, ref: Double) -> CIImage {
    guard shadows != 0 || highlights < 0 else { return img }
    // Edge-aware mask: a Gaussian one bleeds the bright side of an edge into the dark side (halos).
    let mask = Kernels.guided(luma(toEncoded(img)), radius: max(2, 0.01 * ref), eps: 0.01)
    var out = img
    if shadows != 0 {
      let w = weight(mask, [(0, 1), (0.2, 0.8), (0.4, 0.3), (0.65, 0), (1, 0)])
      out = blend(exposure(out, ev: shadows / 100 * (shadows > 0 ? 1.6 : 1.2)), over: out, mask: w)
    }
    if highlights < 0 {
      let w = weight(mask, [(0, 0), (0.4, 0), (0.6, 0.3), (0.8, 0.8), (1, 1)])
      out = blend(exposure(out, ev: highlights / 100 * 2), over: out, mask: w)
    }
    return out
  }

  // MARK: local contrast

  /// Detail = encoded luma minus its guided-filter base (edge-aware, so no halos), added back as a luminance gain on the linear
  /// image. Negative amounts pull toward the base (smoothing). Optionally weighted to midtones.
  static func localContrast(_ img: CIImage, amount: Double, radius: Double, midtones: Bool, eps: Double = 0.01) -> CIImage {
    guard amount != 0 else { return img }
    let base = Kernels.guided(luma(toEncoded(img)), radius: radius.clamped(2, 200), eps: eps)
    let k = Float(amount > 0 ? amount / 100 * 1.5 : amount / 100)
    return Kernels.apply("detailGain", [img, base, k, Float(midtones ? 1 : 0)], extent: img.extent, fallback: img)
  }

  // MARK: dehaze

  /// Simplified dark channel prior on the 512 px proxy: per-pixel dark channel relative to the airlight, plus the airlight itself.
  struct DarkChannel {
    let w: Int, h: Int
    let dark: [Float] // normalized by the mean airlight
    let air: [Float]  // rgb
    var mean: Float { dark.reduce(0, +) / Float(max(dark.count, 1)) }
  }

  static var dcCache: (key: String, dc: DarkChannel)?

  /// Cached by `key` (the proxy's source): the estimate is the same for every slider move, and the live view asks per frame.
  static func darkChannel(_ p: Source.Proxy, key: String) -> DarkChannel {
    if let c = dcCache, c.key == key { return c.dc }
    let dc = darkChannel(p)
    dcCache = (key, dc)
    return dc
  }

  static func darkChannel(_ p: Source.Proxy) -> DarkChannel {
    let n = p.w * p.h
    var minc = [Float](repeating: 0, count: n)
    for i in 0..<n {
      let r: Float = p.rgba[i * 4], g: Float = p.rgba[i * 4 + 1], b: Float = p.rgba[i * 4 + 2]
      minc[i] = max(0, min(r, min(g, b)))
    }
    // 7x7 minimum filter, separable
    let r = 3
    var tmp = minc, dark = minc
    for y in 0..<p.h {
      for x in 0..<p.w {
        var m = Float.greatestFiniteMagnitude
        for k in max(0, x - r)...min(p.w - 1, x + r) { m = min(m, minc[y * p.w + k]) }
        tmp[y * p.w + x] = m
      }
    }
    for y in 0..<p.h {
      for x in 0..<p.w {
        var m = Float.greatestFiniteMagnitude
        for k in max(0, y - r)...min(p.h - 1, y + r) { m = min(m, tmp[k * p.w + x]) }
        dark[y * p.w + x] = m
      }
    }
    // Airlight: mean colour of the brightest 0.1 % of the dark channel.
    let order = (0..<n).sorted { dark[$0] > dark[$1] }.prefix(max(1, n / 1000))
    var air = [Float](repeating: 0, count: 3)
    for i in order { for c in 0..<3 { air[c] += p.rgba[i * 4 + c] / Float(order.count) } }
    air = air.map { max($0, 0.2) }
    let a = air.reduce(0, +) / 3
    return DarkChannel(w: p.w, h: p.h, dark: dark.map { $0 / a }, air: air)
  }

  static func dehaze(_ img: CIImage, amount: Double, dc: DarkChannel?, exposureEV: Double) -> CIImage {
    guard amount != 0 else { return img }
    if amount < 0 {
      // Add haze: mix toward a light grey.
      let t = CGFloat(1 + amount / 100 * 0.5), a = (1 - t) * 0.8
      return matrix(img, r: [t, 0, 0, 0], g: [0, t, 0, 0], b: [0, 0, t, 0], bias: [a, a, a, 0])
    }
    guard let dc else { return img }
    let k = Float(amount / 100 * 0.8)
    var data = [Float](repeating: 0, count: dc.w * dc.h * 4)
    for i in 0..<dc.dark.count {
      let invT = 1 / max(0.1, 1 - k * dc.dark[i]) // t floor 0.1
      data[i * 4] = invT; data[i * 4 + 1] = invT; data[i * 4 + 2] = invT; data[i * 4 + 3] = 1
    }
    let e = img.extent
    let m = CIImage(bitmapData: Data(bytes: data, count: data.count * 4), bytesPerRow: dc.w * 16,
      size: CGSize(width: dc.w, height: dc.h), format: .RGBAf, colorSpace: nil)
    let invT = m.transformed(by: CGAffineTransform(scaleX: e.width / CGFloat(dc.w), y: e.height / CGFloat(dc.h))
      .concatenating(CGAffineTransform(translationX: e.minX, y: e.minY))).clampedToExtent().cropped(to: e)
    // The proxy is decoded without the recipe: scale the airlight with the exposure applied since.
    let g = CGFloat(pow(2, exposureEV))
    let a = dc.air.map { CGFloat($0) * g }
    // J = (I - A) / t + A
    let shifted = matrix(img, r: [1, 0, 0, 0], g: [0, 1, 0, 0], b: [0, 0, 1, 0], bias: [-a[0], -a[1], -a[2], 0])
    let mul = CIFilter.multiplyCompositing()
    mul.inputImage = invT
    mul.backgroundImage = shifted
    return matrix(mul.outputImage ?? shifted, r: [1, 0, 0, 0], g: [0, 1, 0, 0], b: [0, 0, 1, 0], bias: [a[0], a[1], a[2], 0])
  }

  // MARK: color grading

  /// 32^3 cube (gamma-encoded sRGB): luminance-weighted tint per wheel; `balance` moves the shadow/highlight split. Nil if neutral.
  static func gradingCube(_ g: GradingValue) -> Data? {
    let wheels = [g.shadows, g.midtones, g.highlights]
    if wheels.allSatisfy({ $0.sat == 0 }) { return nil }
    // Tint vector per wheel: pure hue colour minus its luminance, so the push does not change brightness.
    let tints: [(Double, Double, Double)] = wheels.map { w in
      let c = Pipeline.hslToRgb(w.hue.truncatingRemainder(dividingBy: 360), 1, 0.5)
      let y = 0.2126 * c.0 + 0.7152 * c.1 + 0.0722 * c.2
      let k = w.sat / 100 * 0.25
      return ((c.0 - y) * k, (c.1 - y) * k, (c.2 - y) * k)
    }
    // Positive balance gives the highlights more of the tonal range (lower split point).
    let pivot = (0.5 - g.balance / 100 * 0.3).clamped(0.15, 0.85)
    func smooth(_ a: Double, _ b: Double, _ x: Double) -> Double {
      let t = ((x - a) / (b - a)).clamped(0, 1)
      return t * t * (3 - 2 * t)
    }
    let n = 32
    var data = [Float]()
    data.reserveCapacity(n * n * n * 4)
    for b in 0..<n {
      for gI in 0..<n {
        for r in 0..<n {
          let (rr, gg, bb) = (Double(r) / 31, Double(gI) / 31, Double(b) / 31)
          let l = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb
          let ws = 1 - smooth(0, pivot, l), wh = smooth(pivot, 1, l), wm = max(0, 1 - ws - wh)
          let w = [ws, wm, wh]
          var o = (rr, gg, bb)
          for i in 0..<3 {
            o.0 += w[i] * tints[i].0
            o.1 += w[i] * tints[i].1
            o.2 += w[i] * tints[i].2
          }
          data.append(contentsOf: [Float(o.0.clamped(0, 1)), Float(o.1.clamped(0, 1)), Float(o.2.clamped(0, 1)), 1])
        }
      }
    }
    return data.withUnsafeBufferPointer { Data(buffer: $0) }
  }

  // MARK: subject

  static func localAdjust(_ img: CIImage, _ a: MaskAdjustValue, ref: Double) -> CIImage {
    var out = img
    if a.exposure != 0 { out = exposure(out, ev: a.exposure) }
    if a.temperature != 0 {
      let f = CIFilter.temperatureAndTint()
      f.inputImage = out
      f.neutral = CIVector(x: 6500, y: 0)
      f.targetNeutral = CIVector(x: 6500 - a.temperature * 30, y: 0)
      out = f.outputImage ?? out
    }
    if a.contrast != 0 {
      var r = RecipeValue()
      r.contrast = a.contrast
      if let lut = Pipeline.toneLUT(r) { out = Pipeline.applyLUT(lut, out) }
    }
    out = localContrast(out, amount: a.clarity, radius: 0.02 * ref, midtones: true)
    if a.saturation != 0 {
      let f = CIFilter.colorControls()
      f.inputImage = out
      f.saturation = Float(1 + a.saturation / 100)
      out = f.outputImage ?? out
    }
    if a.blur > 0 { out = blur(out, radius: a.blur / 100 * 0.015 * ref) }
    return out
  }

  /// `mask` is the cached proxy-size mask, scaled here to the image extent.
  static func subject(_ img: CIImage, _ s: SubjectValue, mask: CIImage) -> CIImage {
    let e = img.extent, m = mask.extent
    let scaled = mask.transformed(by: CGAffineTransform(scaleX: e.width / m.width, y: e.height / m.height)
      .concatenating(CGAffineTransform(translationX: e.minX, y: e.minY))).clampedToExtent().cropped(to: e)
    let ref = Double(min(e.width, e.height))
    let fg = localAdjust(img, s.fg, ref: ref)
    let bg = localAdjust(img, s.bg, ref: ref)
    return blend(fg, over: bg, mask: scaled)
  }

  // MARK: finishing (after crop)

  static func vignette(_ img: CIImage, amount: Double) -> CIImage {
    guard amount != 0 else { return img }
    let e = img.extent
    let half = hypot(e.width, e.height) / 2
    let g = CIFilter.radialGradient()
    g.center = CGPoint(x: e.midX, y: e.midY)
    g.radius0 = Float(half * 0.35)
    g.radius1 = Float(half * 1.0)
    g.color0 = CIColor(red: 0, green: 0, blue: 0)
    g.color1 = CIColor(red: 1, green: 1, blue: 1)
    guard let mask = g.outputImage?.cropped(to: e) else { return img }
    return blend(exposure(img, ev: amount / 100 * 1.5), over: img, mask: mask)
  }

  static func sharpen(_ img: CIImage, amount: Double, ref: Double) -> CIImage {
    guard amount > 0 else { return img }
    let f = CIFilter.sharpenLuminance()
    f.inputImage = img
    f.sharpness = Float(amount / 100 * 1.5)
    f.radius = Float(max(0.5, ref * 0.0012))
    return f.outputImage?.cropped(to: img.extent) ?? img
  }

  /// Film grain: CIRandomGenerator is a pure function of the pixel position, so the preview does not flicker.
  static func grain(_ img: CIImage, amount: Double, ref: Double) -> CIImage {
    guard amount > 0, let noise = CIFilter.randomGenerator().outputImage else { return img }
    let e = img.extent
    let size = max(0.5, ref / 1000) // grain keeps its size relative to the frame (fractional so previews match exports)
    let scaled = noise.transformed(by: CGAffineTransform(scaleX: size, y: size)).cropped(to: e)
    let k = CGFloat(amount / 100 * 1.6) / 3
    // 0.5 + k * (R + G + B - 1.5): mid-grey is the neutral value of soft light
    let bias = 0.5 - 1.5 * k
    let gray = matrix(scaled, r: [k, k, k, 0], g: [k, k, k, 0], b: [k, k, k, 0], bias: [bias, bias, bias, 0])
    let soft = CIFilter.softLightBlendMode()
    soft.inputImage = gray
    soft.backgroundImage = img
    let grained = soft.outputImage ?? img
    let w = weight(luma(toEncoded(img)), [(0, 0.2), (0.25, 0.8), (0.5, 1), (0.75, 0.8), (1, 0.3)])
    return blend(grained, over: img, mask: w).cropped(to: e)
  }
}
