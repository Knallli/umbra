import CoreImage
import ImageIO
import Vision

/// On-device culling signals for one photo (ADR 0009). Every Vision step is independent: a failing one is listed in `failed`
/// and its field stays absent (= unknown), the others still run.
enum Culling {
  static let version = 1
  static let analysisSize = 1024
  /// Eye aspect ratio (eye-contour height / width along the eye axis) below which an eye counts as closed.
  /// Vision's eye contour hugs the lids: open eyes measure ~0.25..0.5, closed ~0.05..0.15.
  static let eyeClosedRatio = 0.18
  /// Faces shorter than this fraction of the image height are too small to judge eyes or quality.
  static let minFaceHeight = 0.04

  /// <= 1024 px, orientation applied. RAW uses the embedded preview when it is big enough, else a reduced-size decode.
  static func load(_ url: URL) throws -> CGImage {
    guard FileManager.default.fileExists(atPath: url.path) else { throw DecodeException("File missing: \(url.lastPathComponent)") }
    let raw = Source.isRaw(url)
    let opts: [CFString: Any] = [
      raw ? kCGImageSourceCreateThumbnailFromImageIfAbsent : kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceThumbnailMaxPixelSize: analysisSize,
      kCGImageSourceCreateThumbnailWithTransform: true,
    ]
    if let src = CGImageSourceCreateWithURL(url as CFURL, nil), let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary),
      !raw || max(cg.width, cg.height) >= 800 { return cg }
    let img = Pipeline.resize(try Source.decode(url, maxDimension: Double(analysisSize), cache: false), maxDimension: Double(analysisSize))
    guard let cg = Pipeline.context.createCGImage(img, from: img.extent.integral, format: .RGBA8, colorSpace: Pipeline.sRGB) else {
      throw DecodeException("Cannot decode image \(url.lastPathComponent)")
    }
    return cg
  }

  static func luma(_ cg: CGImage) -> [Float]? {
    let w = cg.width, h = cg.height
    var px = [UInt8](repeating: 0, count: w * h * 4)
    let ok = px.withUnsafeMutableBytes { buf -> Bool in
      guard let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: Pipeline.sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
      ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
      return true
    }
    guard ok else { return nil }
    var l = [Float](repeating: 0, count: w * h)
    for i in 0..<(w * h) { l[i] = (0.2126 * Float(px[i * 4]) + 0.7152 * Float(px[i * 4 + 1]) + 0.0722 * Float(px[i * 4 + 2])) / 255 }
    return l
  }

  /// Eye openness from a landmark contour: height perpendicular to the corner-to-corner axis over its length, in pixels.
  static func eyeRatio(_ region: VNFaceLandmarkRegion2D?, face: CGRect, size: CGSize) -> Double? {
    guard let region, region.pointCount >= 6 else { return nil }
    let pts = (0..<region.pointCount).map { i -> CGPoint in
      let p = region.normalizedPoints[i]
      return CGPoint(x: Double(p.x) * face.width * size.width, y: Double(p.y) * face.height * size.height)
    }
    guard let a = pts.min(by: { $0.x < $1.x }), let b = pts.max(by: { $0.x < $1.x }) else { return nil }
    let len = hypot(b.x - a.x, b.y - a.y)
    guard len > 2 else { return nil }
    let nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len
    let proj = pts.map { ($0.x - a.x) * nx + ($0.y - a.y) * ny }
    return ((proj.max() ?? 0) - (proj.min() ?? 0)) / len
  }

  static func run(src: String) throws -> [String: Any] {
    let url = Source.url(from: src)
    return try Source.withAccess(url) {
      let cg = try load(url)
      let w = cg.width, h = cg.height
      let size = CGSize(width: w, height: h)
      var out: [String: Any] = ["version": version, "width": w, "height": h]
      var failed: [String] = []
      let handler = VNImageRequestHandler(cgImage: cg, options: [:])

      let aes = VNCalculateImageAestheticsScoresRequest()
      if (try? handler.perform([aes])) != nil, let o = aes.results?.first {
        out["aesthetics"] = Double(o.overallScore) // -1..1
        out["isUtility"] = o.isUtility
      } else { failed.append("aesthetics") }

      // faces: landmarks give the boxes and eye contours, the capture-quality request scores the same observations
      var faces: [[String: Any]] = []
      var boxes: [CGRect] = [] // top-left origin, normalized
      let lm = VNDetectFaceLandmarksRequest()
      if (try? handler.perform([lm])) != nil {
        let found = lm.results ?? []
        let q = VNDetectFaceCaptureQualityRequest()
        q.inputFaceObservations = found
        var quality: [Float?] = found.map { _ in nil }
        if !found.isEmpty {
          if (try? handler.perform([q])) != nil, let r = q.results, r.count == found.count {
            quality = r.map { $0.faceCaptureQuality }
          } else { failed.append("faceQuality") }
        }
        for (i, f) in found.enumerated() {
          let b = f.boundingBox
          let box = CGRect(x: b.minX, y: 1 - b.maxY, width: b.width, height: b.height)
          boxes.append(box)
          var d: [String: Any] = ["box": ["x": box.minX, "y": box.minY, "w": box.width, "h": box.height]]
          if let qv = quality[i] { d["quality"] = Double(qv) }
          if box.height >= minFaceHeight, let l = f.landmarks,
            let le = eyeRatio(l.leftEye, face: b, size: size), let re = eyeRatio(l.rightEye, face: b, size: size) {
            d["eyeRatio"] = min(le, re)
            d["eyesOpen"] = min(le, re) >= eyeClosedRatio
          }
          faces.append(d)
        }
      } else { failed.append("faces") }
      out["faces"] = faces

      // subject region: largest face, else attention saliency, else the central half
      var region = CGRect(x: 0.25, y: 0.25, width: 0.5, height: 0.5)
      if let big = boxes.max(by: { $0.width * $0.height < $1.width * $1.height }) {
        region = big.insetBy(dx: -big.width * 0.2, dy: -big.height * 0.2).intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
      } else {
        let sal = VNGenerateAttentionBasedSaliencyImageRequest()
        if (try? handler.perform([sal])) != nil, let objs = sal.results?.first?.salientObjects, let first = objs.max(by: { $0.confidence < $1.confidence }) {
          let b = first.boundingBox
          region = CGRect(x: b.minX, y: 1 - b.maxY, width: b.width, height: b.height)
        }
      }
      // at least 96 px so the measure has something to look at; a flat region (sky) leaves sharpness unknown
      let cx = Int(region.midX * Double(w)), cy = Int(region.midY * Double(h))
      let hw = max(48, Int(region.width * Double(w) / 2)), hh = max(48, Int(region.height * Double(h) / 2))
      if let l = luma(cg) {
        if let raw = Sharpness.score(l, w, h, region: (cx - hw, cy - hh, cx + hw, cy + hh)) { out["sharpness"] = Sharpness.normalized(raw) }
      } else { failed.append("sharpness") }

      let fp = VNGenerateImageFeaturePrintRequest()
      fp.imageCropAndScaleOption = .scaleFill
      if (try? handler.perform([fp])) != nil, let o = fp.results?.first, o.elementType == .float {
        out["featurePrint"] = ["data": o.data.base64EncodedString(), "revision": fp.revision]
      } else { failed.append("featurePrint") }

      out["failed"] = failed
      return out
    }
  }
}
