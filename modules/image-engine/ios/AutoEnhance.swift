import CoreImage
import CoreImage.CIFilterBuiltins
import Vision

enum AutoEnhance {
  /// Maps Core Image auto-adjust filters + mean luminance onto recipe fields. Only non-neutral fields are returned.
  static func run(src: String) throws -> [String: Any] {
    let url = Source.url(from: src)
    return try Source.withAccess(url) {
      var image = try Source.decode(url, maxDimension: 1024)
      image = Pipeline.resize(image, maxDimension: 1024)

      let hasFace = detectFace(image)
      var out: [String: Any] = [:]

      for f in image.autoAdjustmentFilters(options: [.redEye: false]) {
        switch f.name {
        case "CIHighlightShadowAdjust":
          if let s = f.value(forKey: "inputShadowAmount") as? Double, abs(s) > 0.01 {
            out["shadows"] = (s * 100).clamped(-100, 100).rounded()
          }
        case "CIVibrance":
          if let v = f.value(forKey: "inputAmount") as? Double, abs(v) > 0.01 {
            out["vibrance"] = (v * 100).clamped(-100, 100).rounded()
          }
        case "CIToneCurve":
          if let curve = toneCurve(f) { out["curve"] = curve }
        case "CITemperatureAndTint":
          // Inverse of the render mapping: temperature = (neutral - target) / 30 K per unit, tint = -(target.y - neutral.y).
          if let n = f.value(forKey: "inputNeutral") as? CIVector,
            let t = f.value(forKey: "inputTargetNeutral") as? CIVector {
            let temp = ((n.x - t.x) / 30).clamped(-100, 100).rounded()
            let tint = (-(t.y - n.y)).clamped(-100, 100).rounded()
            if temp != 0 { out["temperature"] = temp }
            if tint != 0 { out["tint"] = tint }
          }
        case "CIFaceBalance":
          // Approximation: inputWarmth (0..1, 0.5 neutral) scaled by inputStrength -> up to +/-30 temperature.
          if out["temperature"] == nil, let w = f.value(forKey: "inputWarmth") as? Double {
            let s = (f.value(forKey: "inputStrength") as? Double) ?? 1
            let temp = ((w - 0.5) * 60 * s).clamped(-100, 100).rounded()
            if temp != 0 { out["temperature"] = temp }
          }
        default: break
        }
      }

      if let ev = exposureDelta(image) { out["exposure"] = ev }

      if hasFace, let v = out["vibrance"] as? Double, v > 25 { out["vibrance"] = 25.0 }
      return out
    }
  }

  /// CIToneCurve points 0..4 -> recipe curve; end points are pinned to [0,0] and [1,1] per the contract. Nil if ~identity.
  static func toneCurve(_ f: CIFilter) -> [[Double]]? {
    var pts: [[Double]] = []
    for i in 0..<5 {
      guard let v = f.value(forKey: "inputPoint\(i)") as? CIVector else { return nil }
      pts.append([Double(v.x).clamped(0, 1), Double(v.y).clamped(0, 1)])
    }
    guard pts.contains(where: { abs($0[0] - $0[1]) > 0.01 }) else { return nil }
    pts[0] = [0, 0]
    pts[4] = [1, 1]
    return pts
  }

  /// EV needed to bring mean (sRGB-encoded) luminance to 0.45; nil if below 0.1 EV.
  static func exposureDelta(_ image: CIImage) -> Double? {
    let f = CIFilter.areaAverage()
    f.inputImage = image
    f.extent = image.extent
    guard let avg = f.outputImage else { return nil }
    var px = [UInt8](repeating: 0, count: 4)
    Pipeline.context.render(avg, toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1),
      format: .RGBA8, colorSpace: Pipeline.sRGB)
    let luma = (0.2126 * Double(px[0]) + 0.7152 * Double(px[1]) + 0.0722 * Double(px[2])) / 255
    guard luma > 0.01 else { return nil }
    let ev = (2.2 * log2(0.45 / luma)).clamped(-1.5, 1.5)
    return abs(ev) < 0.1 ? nil : (ev * 100).rounded() / 100
  }

  static func detectFace(_ image: CIImage) -> Bool {
    let req = VNDetectFaceRectanglesRequest()
    try? VNImageRequestHandler(ciImage: image, options: [:]).perform([req])
    return !(req.results?.isEmpty ?? true)
  }
}
