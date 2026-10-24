import CoreImage
import Vision

enum AutoEnhance {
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
      let sorted = lum.sorted()
      func pct(_ q: Double) -> Double { Double(sorted[min(n - 1, Int(Double(n - 1) * q))]) }
      let p005 = pct(0.005), p995 = max(pct(0.995), 1e-4)
      let ev = min(log2(0.18 / lw), log2(0.92 / p995)).clamped(-3, 3)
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
      set("contrast", ((2.5 - sigma) / 2.5).clamped(-1, 1) * 40, -100, 100)

      // shadows / highlights from the mass below 2^-4 and above 0.7 after exposure
      let dark = Double(lum.filter { Double($0) * gain < 0.0625 }.count) / Double(n)
      let bright = Double(lum.filter { Double($0) * gain > 0.7 }.count) / Double(n)
      set("shadows", ((dark - 0.25) * 400).clamped(0, 100) * 0.5, -100, 100)
      set("highlights", -((bright - 0.05) * 400).clamped(0, 100) * 0.5, -100, 100)

      // white balance: shades-of-gray (p = 6) without clipped / very dark pixels, partly applied
      var acc = [Double](repeating: 0, count: 3), cnt = 0.0
      for i in 0..<n where lum[i] > 0.01 {
        let c = (0..<3).map { Double(p.rgba[i * 4 + $0]) }
        if c.max()! > 0.98 { continue }
        for k in 0..<3 { acc[k] += pow(max(c[k], 1e-6), 6) }
        cnt += 1
      }
      if cnt > 20 {
        let m = acc.map { pow($0 / cnt, 1.0 / 6) }
        let rb = log(m[0] / m[2]), gm = log(m[1] / (m[0] * m[2]).squareRoot())
        let k = p.isRaw ? 0.5 : 0.75
        // Soft threshold: warm indoor light is mood, not a cast; only the part beyond 15 is corrected.
        let t = -rb / 0.26 * 100 * k
        let lim = p.isRaw ? 25.0 : 35.0
        set("temperature", (t.magnitude > 15 ? (t.magnitude - 15) * (t < 0 ? -1 : 1) : 0), -lim, lim)
        // RAW tint is scaled by Source.rawTintScale in the decoder: same result in decoder units as before
        set("tint", gm / 0.2 * 100 * (p.isRaw ? k / Source.rawTintScale : k), -40, 40)
      }

      // vibrance toward mean CIELAB chroma 30, skin hues count half
      let face = detectFace(p.image)
      var chroma = 0.0, wsum = 0.0, skin = 0.0
      for i in stride(from: 0, to: n, by: 3) {
        let (c, h) = labChroma(Double(p.rgba[i * 4]), Double(p.rgba[i * 4 + 1]), Double(p.rgba[i * 4 + 2]))
        let isSkin = h >= 20 && h <= 50
        let w = isSkin ? 0.5 : 1
        chroma += c * w; wsum += w; if isSkin { skin += 1 }
      }
      if wsum > 0 {
        var v = ((30 - chroma / wsum) * 2).clamped(-20, 40)
        v *= 1 - 0.5 * (skin / Double(max(1, (n + 2) / 3))).clamped(0, 1)
        if face { v = min(v, 25) }
        set("vibrance", v, -100, 100)
      }

      // mild dehaze when the dark channel is high
      let dm = Double(Effects.darkChannel(p).mean)
      set("dehaze", ((dm - 0.35) * 60).clamped(0, 15), -100, 100)

      if mask != nil {
        func adj(_ e: Double, _ c: Double, _ s: Double) -> [String: Any] {
          ["exposure": e, "contrast": 0.0, "clarity": c, "saturation": s, "temperature": 0.0]
        }
        var bg = adj(-0.3, 0, -10)
        bg["blur"] = 0.0
        out["subject"] = ["fg": adj(0, 10, 0), "bg": bg] as [String: Any]
      }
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

  static func detectFace(_ image: CIImage) -> Bool {
    let req = VNDetectFaceRectanglesRequest()
    try? VNImageRequestHandler(ciImage: image, options: [:]).perform([req])
    return !(req.results?.isEmpty ?? true)
  }
}
