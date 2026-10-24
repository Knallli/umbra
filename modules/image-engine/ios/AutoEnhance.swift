import CoreImage
import Vision

enum AutoEnhance {
  /// Per-scene metering tweaks (ADR 0013). `general` is the untuned behaviour.
  struct Tuning {
    var key = 0.18          // Reinhard target for the log-average luminance
    var contrast = 1.0      // scales the contrast result
    var shadows = 1.0       // scales the shadow lift
    var wbK = 1.0           // scales white balance strength
    var wbDead = 15.0       // temperature deadzone (mood, not a cast)
    var warm = 0.0          // added to temperature
    var vibrance = 0.0      // added to vibrance
    var vibranceMax = 40.0
    var faceCap = 25.0      // vibrance cap when a face is present
    var saturation = 0.0
    var clarity = 0.0
    var dehaze: ClosedRange<Double> = 0...15
    var noise = 0.0
  }

  static func tuning(_ scene: String) -> Tuning {
    var t = Tuning()
    switch scene {
    case "night": t.key = 0.09; t.shadows = 0.3; t.wbK = 0.5; t.dehaze = 0...0; t.noise = 20
    case "snow": t.key = 0.30; t.wbK = 1.2; t.wbDead = 6; t.dehaze = 0...0
    case "sunset": t.wbK = 0.3; t.wbDead = 40; t.vibrance = 10; t.vibranceMax = 50
    case "landscape": t.vibrance = 8; t.clarity = 8; t.dehaze = 5...20
    case "portrait": t.contrast = 0.5; t.wbK = 0.5; t.warm = 4; t.faceCap = 15
    case "food": t.warm = 4; t.saturation = 6; t.vibrance = 6
    case "architecture": t.clarity = 8; t.wbDead = 8
    default: break
    }
    return t
  }

  /// Vision identifier -> scene, first scene whose best confidence reaches its threshold wins (portrait is decided by faces / people before the table).
  static let sceneTable: [(scene: String, min: Float, ids: Set<String>)] = [
    ("sunset", 0.3, ["sunset_sunrise"]),
    ("night", 0.3, ["night_sky", "fireworks", "nightclub", "moon"]),
    ("snow", 0.4, ["snow", "glacier", "iceberg", "ice", "beach", "snowboarding", "winter_sport"]),
    ("food", 0.4, ["food", "dessert", "fruit", "vegetable", "seafood", "rice", "frozen_dessert", "wedding_cake"]),
    ("architecture", 0.4, ["building", "cityscape", "skyscraper", "tower", "bridge", "monument", "castle", "house_single", "belltower", "clock_tower", "lighthouse", "street", "interior_room", "living_room"]),
    ("landscape", 0.4, ["mountain", "forest", "lake", "ocean", "water_body", "waterfall", "canyon", "cliff", "hill", "desert", "sky", "blue_sky", "cloudy", "garden", "rice_field"]),
  ]

  /// One scene per photo. Very low log-average luminance is night, a large face or a "people" label is portrait.
  static func classify(_ image: CIImage, logAvg: Double, faceArea: Double) -> String {
    if logAvg < 0.02 { return "night" }
    let req = VNClassifyImageRequest()
    try? VNImageRequestHandler(ciImage: image, options: [:]).perform([req])
    var conf: [String: Float] = [:]
    for o in req.results ?? [] { conf[o.identifier] = o.confidence }
    func best(_ ids: Set<String>) -> Float { ids.map { conf[$0] ?? 0 }.max() ?? 0 }
    for row in sceneTable.prefix(3) where best(row.ids) >= row.min { return row.scene }
    if faceArea >= 0.03 || best(["people", "baby", "child", "adult", "bride", "groom"]) >= 0.6 { return "portrait" }
    return sceneTable.dropFirst(3).first { best($0.ids) >= $0.min }?.scene ?? "general"
  }

  /// Own histogram analysis on a <= 512 px linear proxy (ADR 0007). Only non-neutral fields are returned, never crop.
  static func run(src: String, subject: Bool) throws -> [String: Any] {
    let url = Source.url(from: src)
    return try Source.withAccess(url) {
      let p = try Source.proxy(url)
      let n = p.w * p.h
      let mask = subject ? try Subject.entry(for: url) : nil

      // Luminance, subject weight per pixel
      var lum = [Float](repeating: 0, count: n)
      var sw = [Float](repeating: 0, count: n)
      for i in 0..<n {
        let r = p.rgba[i * 4], g = p.rgba[i * 4 + 1], b = p.rgba[i * 4 + 2]
        lum[i] = max(0, 0.2126 * r + 0.7152 * g + 0.0722 * b)
        if let m = mask {
          let x = (i % p.w) * m.w / p.w, y = (i / p.w) * m.h / p.h
          sw[i] = Float(m.bytes[y * m.w + x]) / 255
        }
      }

      // exposure: Reinhard key with a highlight guard
      let lg = exp(lum.reduce(0.0) { $0 + Double(log(1e-4 + $1)) } / Double(n))
      var lw = lg
      if let _ = mask {
        let total = Double(sw.reduce(0, +))
        if total > 1 {
          var s = 0.0
          for i in 0..<n { s += Double(sw[i]) * Double(log(1e-4 + lum[i])) }
          lw = exp(0.3 * log(lg) + 0.7 * s / total)
        }
      }
      let faceArea = largestFace(p.image)
      let scene = classify(p.image, logAvg: Double(lg), faceArea: faceArea)
      let tu = tuning(scene)
      let sorted = lum.sorted()
      func pct(_ q: Double) -> Double { Double(sorted[min(n - 1, Int(Double(n - 1) * q))]) }
      let p005 = pct(0.005), p995 = max(pct(0.995), 1e-4)
      let ev = min(log2(tu.key / lw), log2(0.92 / p995)).clamped(-3, 3)
      let gain = pow(2, ev)

      var out: [String: Any] = [:]
      func set(_ k: String, _ v: Double, _ lo: Double, _ hi: Double) {
        let c = v.clamped(lo, hi).rounded()
        if c != 0 { out[k] = c }
      }
      let evR = (ev * 100).rounded() / 100
      if evR != 0 { out["exposure"] = evR }

      // blacks / whites: push the encoded P0.5 / P99.5 toward 0.02 / 0.95 (only crush blacks, never lift)
      func enc(_ v: Double) -> Double { let c = v.clamped(0, 1); return c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055 }
      let e0 = enc(p005 * gain), e1 = enc(p995 * gain)
      set("blacks", -((e0 - 0.02) / 0.15).clamped(0, 1) * 80, -100, 100)
      set("whites", ((0.95 - e1) / 0.15).clamped(-1, 1) * 80, -100, 100)

      // contrast from the spread of log luminance
      let logs = lum.map { Double(log2(max($0, 1 / 1024))) }
      let mean = logs.reduce(0, +) / Double(n)
      let sigma = (logs.reduce(0) { $0 + ($1 - mean) * ($1 - mean) } / Double(n)).squareRoot()
      set("contrast", ((2.5 - sigma) / 2.5).clamped(-1, 1) * 40 * tu.contrast, -100, 100)

      // shadows / highlights from the mass below 2^-4 and above 0.7 after exposure
      let dark = Double(lum.filter { Double($0) * gain < 0.0625 }.count) / Double(n)
      let bright = Double(lum.filter { Double($0) * gain > 0.7 }.count) / Double(n)
      set("shadows", ((dark - 0.25) * 400).clamped(0, 100) * 0.5 * tu.shadows, -100, 100)
      set("highlights", -((bright - 0.05) * 400).clamped(0, 100) * 0.5, -100, 100)

      // white balance: shades-of-gray (p = 6) without clipped / very dark pixels, partly applied
      var acc = [Double](repeating: 0, count: 3), cnt = 0.0
      for i in 0..<n where lum[i] > 0.01 {
        let c = (0..<3).map { Double(p.rgba[i * 4 + $0]) }
        if c.max()! > 0.98 { continue }
        // a large face dominates the mean: skin is not a gray reference
        if faceArea >= 0.03 {
          let (ch, hue) = labChroma(c[0], c[1], c[2])
          if hue >= 20 && hue <= 50 && ch > 10 { continue }
        }
        for k in 0..<3 { acc[k] += pow(max(c[k], 1e-6), 6) }
        cnt += 1
      }
      if cnt > 20 {
        let m = acc.map { pow($0 / cnt, 1.0 / 6) }
        let rb = log(m[0] / m[2]), gm = log(m[1] / (m[0] * m[2]).squareRoot())
        let k = (p.isRaw ? 0.5 : 0.75) * tu.wbK
        // Soft threshold: warm indoor light is mood, not a cast; only the part beyond 15 is corrected.
        let t = -rb / 0.26 * 100 * k
        let lim = p.isRaw ? 25.0 : 35.0
        set("temperature", (t.magnitude > tu.wbDead ? (t.magnitude - tu.wbDead) * (t < 0 ? -1 : 1) : 0) + tu.warm, -lim, lim)
        // RAW tint is scaled by Source.rawTintScale in the decoder: same result in decoder units as before
        let g = gm / 0.2 * 100 * (p.isRaw ? k / Source.rawTintScale : k)
        set("tint", g.magnitude > 8 ? (g.magnitude - 8) * (g < 0 ? -1 : 1) : 0, -20, 20)
      }

      // vibrance toward mean CIELAB chroma 30, skin hues count half
      let face = faceArea > 0
      var chroma = 0.0, wsum = 0.0, skin = 0.0
      for i in stride(from: 0, to: n, by: 3) {
        let (c, h) = labChroma(Double(p.rgba[i * 4]), Double(p.rgba[i * 4 + 1]), Double(p.rgba[i * 4 + 2]))
        let isSkin = h >= 20 && h <= 50
        let w = isSkin ? 0.5 : 1
        chroma += c * w; wsum += w; if isSkin { skin += 1 }
      }
      if wsum > 0 {
        var v = ((30 - chroma / wsum) * 2).clamped(-20, tu.vibranceMax)
        v *= 1 - 0.5 * (skin / Double(max(1, (n + 2) / 3))).clamped(0, 1)
        if face { v = min(v, tu.faceCap) }
        set("vibrance", v + tu.vibrance, -100, 100)
      }

      // mild dehaze when the dark channel is high
      let dm = Double(Effects.darkChannel(p).mean)
      set("dehaze", ((dm - 0.35) * 60).clamped(tu.dehaze.lowerBound, tu.dehaze.upperBound), -100, 100)
      set("saturation", tu.saturation, -100, 100)
      set("clarity", tu.clarity, -100, 100)
      set("noise", tu.noise, 0, 100)
      set("colorNoise", tu.noise, 0, 100)

      if mask != nil {
        func adj(_ e: Double, _ c: Double, _ s: Double) -> [String: Any] {
          ["exposure": e, "contrast": 0.0, "clarity": c, "saturation": s, "temperature": 0.0]
        }
        var bg = adj(-0.3, 0, -10)
        bg["blur"] = 0.0
        out["subject"] = ["fg": adj(0, 10, 0), "bg": bg] as [String: Any]
      }
      out["scene"] = scene
      return out
    }
  }

  /// CIELAB chroma and hue angle (degrees) of a linear sRGB pixel.
  static func labChroma(_ r: Double, _ g: Double, _ b: Double) -> (Double, Double) {
    let (r, g, b) = (r.clamped(0, 1), g.clamped(0, 1), b.clamped(0, 1))
    let x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    let y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    let z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    func f(_ t: Double) -> Double { t > 0.008856 ? cbrt(t) : 7.787 * t + 16.0 / 116 }
    let a = 500 * (f(x) - f(y)), bb = 200 * (f(y) - f(z))
    var h = atan2(bb, a) * 180 / .pi
    if h < 0 { h += 360 }
    return ((a * a + bb * bb).squareRoot(), h)
  }

  /// Area of the largest face as a fraction of the frame, 0 = none.
  static func largestFace(_ image: CIImage) -> Double {
    let req = VNDetectFaceRectanglesRequest()
    try? VNImageRequestHandler(ciImage: image, options: [:]).perform([req])
    return (req.results ?? []).map { Double($0.boundingBox.width * $0.boundingBox.height) }.max() ?? 0
  }
}
