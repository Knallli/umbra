import Foundation

/// Focus measure on a gamma-encoded luminance plane (0..1, rows top to bottom). No dependencies, so it can be calibrated standalone.
///
/// Re-blur method (Crete et al. 2007): blur the plane once more and see how much gradient energy that destroys.
/// A sharp region loses a lot, a region that is already blurred (focus miss, motion) loses almost nothing.
/// Because the loss is a fraction of the region's own gradient energy, contrast, exposure and scene content cancel out,
/// which is what lets one threshold work across ISO and scenes. Known limit: strong noise is also removed by the blur and reads as sharp.
enum Sharpness {
  /// raw values at or above this count as fully sharp (calibrated on blurred copies of real photos: sharp 0.2..0.5, sigma 0.7 px blur ~0.1, sigma >= 1.2 px < 0.05)
  static let sharpRaw = 0.3
  static func normalized(_ raw: Double) -> Double { min(1, raw / sharpRaw) }

  /// Gradient energy sum |dx| + |dy| over the pixel rect `r`.
  static func gradient(_ l: [Float], _ w: Int, _ h: Int, _ r: (x0: Int, y0: Int, x1: Int, y1: Int)) -> Double {
    let x0 = max(0, r.x0), y0 = max(0, r.y0), x1 = min(w - 1, r.x1), y1 = min(h - 1, r.y1)
    guard x1 > x0, y1 > y0 else { return 0 }
    var sum = 0.0
    for y in y0..<y1 {
      for x in x0..<x1 {
        let i = y * w + x
        sum += Double(abs(l[i + 1] - l[i]) + abs(l[i + w] - l[i]))
      }
    }
    return sum
  }

  /// `passes` x separable [1 2 1] / 4 (sigma = sqrt(passes / 2) px), edges clamped.
  static func blur(_ l: [Float], _ w: Int, _ h: Int, passes: Int) -> [Float] {
    var a = l, b = l
    for _ in 0..<passes {
      for y in 0..<h {
        for x in 0..<w {
          let i = y * w + x
          b[i] = (a[x > 0 ? i - 1 : i] + 2 * a[i] + a[x < w - 1 ? i + 1 : i]) / 4
        }
      }
      for y in 0..<h {
        for x in 0..<w {
          let i = y * w + x
          a[i] = (b[y > 0 ? i - w : i] + 2 * b[i] + b[y < h - 1 ? i + w : i]) / 4
        }
      }
    }
    return a
  }

  /// Raw 0..1 value (fraction of gradient energy removed by the re-blur); nil when the region is flat and carries no focus information.
  static func score(_ l: [Float], _ w: Int, _ h: Int, region r: (x0: Int, y0: Int, x1: Int, y1: Int)) -> Double? {
    let g = gradient(l, w, h, r)
    let area = Double(max(1, (r.x1 - r.x0) * (r.y1 - r.y0)))
    guard g / area > 0.002 else { return nil } // mean gradient below ~0.5/255 per pixel: sky, blank wall
    return max(0, 1 - gradient(blur(l, w, h, passes: 2), w, h, r) / g)
  }
}
