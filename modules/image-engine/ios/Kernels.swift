import CoreImage
import CoreImage.CIFilterBuiltins

/// Runtime-compiled Core Image Metal kernels (no build flags needed) and the edge-aware guided filter built on them.
enum Kernels {
  static let source = """
  #include <CoreImage/CoreImage.h>

  [[ stitchable ]] float4 sq(coreimage::sample_t s) { return float4(s.rgb * s.rgb, 1.0); }

  // Guided filter coefficients from the box means of I and I*I: a = var / (var + eps), b = (1 - a) * mean.
  [[ stitchable ]] float4 gfCoeff(coreimage::sample_t m, coreimage::sample_t mm, float eps) {
    float v = max(mm.r - m.r * m.r, 0.0);
    float a = v / (v + eps);
    return float4(a, (1.0 - a) * m.r, 0.0, 1.0);
  }

  // q = mean(a) * I + mean(b)
  [[ stitchable ]] float4 gfApply(coreimage::sample_t i, coreimage::sample_t ab) {
    float q = ab.r * i.r + ab.g;
    return float4(q, q, q, 1.0);
  }

  float oetf(float x) { return x <= 0.0031308 ? 12.92 * x : 1.055 * pow(x, 1.0 / 2.4) - 0.055; }
  float eotf(float x) { return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4); }

  // Local contrast: detail = encoded luma - its edge-aware base, scaled by k (optionally weighted to midtones),
  // applied to linear RGB as a luminance gain.
  [[ stitchable ]] float4 detailGain(coreimage::sample_t lin, coreimage::sample_t base, float k, float mid) {
    float L = dot(lin.rgb, float3(0.2126, 0.7152, 0.0722));
    float le = oetf(max(L, 0.0));
    float w = mid > 0.5 ? 0.25 + 0.75 * (1.0 - pow(min(abs(2.0 * le - 1.0), 1.0), 1.5)) : 1.0;
    float le2 = max(le + k * (le - base.r) * w, 0.0);
    float g = L > 1e-5 ? clamp(eotf(le2) / L, 0.0, 16.0) : 1.0;
    return float4(lin.rgb * g, lin.a);
  }

  // Tone LUT result for the SDR part plus the untouched range above 1 (HDR highlights).
  [[ stitchable ]] float4 addExcess(coreimage::sample_t orig, coreimage::sample_t mapped) {
    return float4(mapped.rgb + max(orig.rgb - 1.0, 0.0), mapped.a);
  }

  // Chroma-only smoothing: the blurred colour with the original luminance.
  [[ stitchable ]] float4 chromaSmooth(coreimage::sample_t orig, coreimage::sample_t blurred) {
    float3 w = float3(0.2126, 0.7152, 0.0722);
    return float4(blurred.rgb + (dot(orig.rgb, w) - dot(blurred.rgb, w)), orig.a);
  }

  // Cross-guided filter (guide I, input p): pack the four moments, then a = cov(I,p) / (var(I) + eps), b = mean(p) - a * mean(I).
  [[ stitchable ]] float4 ipPack(coreimage::sample_t i, coreimage::sample_t p) {
    return float4(i.r, p.r, i.r * p.r, i.r * i.r);
  }

  [[ stitchable ]] float4 gfCoeffIP(coreimage::sample_t m, float eps) {
    float a = (m.b - m.r * m.g) / (max(m.a - m.r * m.r, 0.0) + eps);
    return float4(a, m.g - a * m.r, 0.0, 1.0);
  }

  // Lens blur weight: 0 inside the sharp band around the focus depth, ramping to 1.
  [[ stitchable ]] float4 depthWeight(coreimage::sample_t d, float focus, float band, float ramp) {
    float w = clamp((abs(d.r - focus) - band) / ramp, 0.0, 1.0);
    return float4(w, w, w, 1.0);
  }

  // x = any channel at 0, y = any channel at 1 (8-bit equivalents of the encoded image)
  [[ stitchable ]] float4 clipMask(coreimage::sample_t s) {
    float lo = min(s.r, min(s.g, s.b)), hi = max(s.r, max(s.g, s.b));
    return float4(lo < 0.5 / 255.0 ? 1.0 : 0.0, hi > 254.5 / 255.0 ? 1.0 : 0.0, 0.0, 1.0);
  }
  """

  static let kernels: [String: CIColorKernel] = {
    var out: [String: CIColorKernel] = [:]
    do {
      for k in try CIKernel.kernels(withMetalString: source) {
        if let c = k as? CIColorKernel { out[c.name] = c }
      }
    } catch {
      NSLog("[ImageEngine] kernel compile failed: \(error)")
    }
    return out
  }()

  /// Applies a kernel; images and floats in the order of the Metal arguments. Returns the first image when the kernel is missing.
  static func apply(_ name: String, _ args: [Any], extent: CGRect, fallback: CIImage) -> CIImage {
    kernels[name]?.apply(extent: extent, arguments: args) ?? fallback
  }

  // MARK: guided filter

  static func box(_ img: CIImage, radius: Double) -> CIImage {
    let f = CIFilter.boxBlur()
    f.inputImage = img.clampedToExtent()
    f.radius = Float(radius)
    return (f.outputImage ?? img).cropped(to: img.extent)
  }

  /// Edge-preserving smoothing of a gray image (self-guided, He et al.). Works on a copy downsampled so the box radius is ~4 px,
  /// then upsamples the linear coefficients, so the cost does not grow with the radius. `eps` is a variance in 0..1 units.
  static func guided(_ gray: CIImage, radius: Double, eps: Double) -> CIImage {
    let e = gray.extent
    guard e.width >= 8, e.height >= 8, kernels["gfCoeff"] != nil else { return Effects.blur(gray, radius: radius * 0.6) }
    let o = CGPoint(x: e.minX, y: e.minY)
    let g = gray.transformed(by: CGAffineTransform(translationX: -o.x, y: -o.y))
    let full = g.extent
    let s = max(1, (radius / 4).rounded(.down))
    var small = g
    if s > 1 {
      let f = CIFilter.lanczosScaleTransform()
      f.inputImage = g
      f.scale = Float(1 / s)
      f.aspectRatio = 1
      small = f.outputImage ?? g
    }
    let r = max(1, radius / s)
    let se = small.extent
    let mean = box(small, radius: r)
    let meanSq = box(apply("sq", [small], extent: se, fallback: small), radius: r)
    let ab = apply("gfCoeff", [mean, meanSq, Float(eps)], extent: se, fallback: mean)
    var abm = box(ab, radius: r)
    if s > 1 {
      abm = abm.transformed(by: CGAffineTransform(scaleX: full.width / se.width, y: full.height / se.height)).clampedToExtent().cropped(to: full)
    }
    let q = apply("gfApply", [g, abm], extent: full, fallback: g)
    return q.transformed(by: CGAffineTransform(translationX: o.x, y: o.y))
  }

  /// Smooths `p` so it follows the edges of `guide` (both gray, same extent); same downsampling trick as above.
  static func guided(_ p: CIImage, guide: CIImage, radius: Double, eps: Double) -> CIImage {
    let e = p.extent
    guard e.width >= 8, e.height >= 8, kernels["gfCoeffIP"] != nil else { return p }
    let o = CGPoint(x: e.minX, y: e.minY)
    let move = CGAffineTransform(translationX: -o.x, y: -o.y)
    let g = guide.transformed(by: move), pp = p.transformed(by: move)
    let full = g.extent
    let s = max(1, (radius / 4).rounded(.down))
    func down(_ img: CIImage) -> CIImage {
      guard s > 1 else { return img }
      let f = CIFilter.lanczosScaleTransform()
      f.inputImage = img
      f.scale = Float(1 / s)
      f.aspectRatio = 1
      return f.outputImage ?? img
    }
    let gs = down(g), ps = down(pp)
    let r = max(1, radius / s)
    let se = gs.extent
    let m = box(apply("ipPack", [gs, ps], extent: se, fallback: gs), radius: r)
    var abm = box(apply("gfCoeffIP", [m, Float(eps)], extent: se, fallback: m), radius: r)
    if s > 1 {
      abm = abm.transformed(by: CGAffineTransform(scaleX: full.width / se.width, y: full.height / se.height)).clampedToExtent().cropped(to: full)
    }
    let q = apply("gfApply", [g, abm], extent: full, fallback: pp)
    return q.transformed(by: CGAffineTransform(translationX: o.x, y: o.y))
  }
}
