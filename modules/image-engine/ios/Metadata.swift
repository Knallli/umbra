import ImageIO

enum Metadata {
  static func read(src: String) throws -> [String: Any] {
    let url = Source.url(from: src)
    return try Source.withAccess(url) {
      guard let p = Source.properties(url), let size = Source.pixelSize(url) else {
        throw DecodeException("Cannot read metadata of \(url.lastPathComponent)")
      }
      let exif = p[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
      let aux = p[kCGImagePropertyExifAuxDictionary] as? [CFString: Any] ?? [:]
      let tiff = p[kCGImagePropertyTIFFDictionary] as? [CFString: Any] ?? [:]
      let gps = p[kCGImagePropertyGPSDictionary] as? [CFString: Any] ?? [:]

      var out: [String: Any] = ["width": Int(size.width), "height": Int(size.height)]
      if let d = exif[kCGImagePropertyExifDateTimeOriginal] as? String { out["captureDate"] = iso(d, exif["OffsetTimeOriginal" as CFString] as? String) }
      if let v = tiff[kCGImagePropertyTIFFMake] as? String { out["make"] = v }
      if let v = tiff[kCGImagePropertyTIFFModel] as? String { out["model"] = v }
      if let v = (exif[kCGImagePropertyExifLensModel] ?? aux[kCGImagePropertyExifAuxLensModel]) as? String { out["lens"] = v }
      if let v = (exif[kCGImagePropertyExifISOSpeedRatings] as? [Int])?.first { out["iso"] = v }
      if let v = exif[kCGImagePropertyExifFNumber] as? Double { out["aperture"] = v }
      if let v = exif[kCGImagePropertyExifExposureTime] as? Double, v > 0 {
        out["shutter"] = shutter(v)
        out["exposureTime"] = v
      }
      if let v = exif[kCGImagePropertyExifExposureBiasValue] as? Double { out["exposureBias"] = v }
      if let v = exif[kCGImagePropertyExifSubsecTimeOriginal] as? String, let f = Double("0.\(v.trimmingCharacters(in: .whitespaces))") { out["subSecond"] = f }
      if let v = exif[kCGImagePropertyExifFocalLength] as? Double { out["focalLength"] = v }
      if let lat = coord(gps, kCGImagePropertyGPSLatitude, kCGImagePropertyGPSLatitudeRef, "S"),
        let lon = coord(gps, kCGImagePropertyGPSLongitude, kCGImagePropertyGPSLongitudeRef, "W") {
        out["latitude"] = lat
        out["longitude"] = lon
      }
      return out
    }
  }

  /// "2024:05:12 14:03:22" + "+02:00" -> "2024-05-12T14:03:22+02:00" (no zone if offset missing).
  static func iso(_ date: String, _ offset: String?) -> String {
    let parts = date.split(separator: " ")
    guard parts.count == 2 else { return date }
    return parts[0].replacingOccurrences(of: ":", with: "-") + "T" + parts[1] + (offset ?? "")
  }

  static func shutter(_ t: Double) -> String {
    if t < 1 { return "1/\(Int((1 / t).rounded()))" }
    return (t == t.rounded() ? String(Int(t)) : String(format: "%.1f", t)) + "\""
  }

  static func coord(_ gps: [CFString: Any], _ key: CFString, _ refKey: CFString, _ negative: String) -> Double? {
    guard let v = gps[key] as? Double else { return nil }
    return (gps[refKey] as? String)?.uppercased() == negative ? -v : v
  }
}
