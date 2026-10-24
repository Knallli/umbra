# 0007: RAW development, auto-optimize and subject masks

Status: accepted, 2026-10-24

## Context
The editor only had global Core Image filters on a display-referred image, and `autoEnhance` copied `CIImage.autoAdjustmentFilters()`. That clips highlights on RAW before recovery, has no local contrast, no detail controls and no local (subject) edits.

## Decision
- **RAW is developed in the decoder first.** `CIRAWFilter` gets exposure (linear, before its tone curve), white balance (`neutralTemperature`/`neutralTint` relative to as-shot), `highlightRecoveryEnabled` (iOS 26, gated by `isHighlightRecoverySupported`), `lensCorrectionEnabled`, `luminanceNoiseReductionAmount`, `colorNoiseReductionAmount`. Each `is…Supported` flag is checked. The decoder's own boost curve stays (camera-like look); everything after it is display-referred.
- **Order** follows Lightroom/darktable practice: exposure and white balance in linear → highlights/shadows/whites/blacks → contrast/curve → presence (dehaze, clarity, texture) → color (HSL, grading, vibrance, saturation) → local (subject) → geometry → vignette → sharpen → grain. See CONTRACTS §2.
- **Local contrast** by blur differences on luminance: clarity = large radius (≈2 % of the short side), weighted to midtones; texture = small radius (≈0.15 %). Dehaze = simplified dark channel prior (min filter, airlight from brightest dark-channel pixels, t floor 0.1), negative values add haze.
- **Auto** is our own histogram analysis, not Apple's auto filters:
  - stats on a ≤ 512 px linear proxy, L = 0.2126 R + 0.7152 G + 0.0722 B
  - exposure: `EV = clamp(min(log2(0.18 / Lw), log2(0.92 / P99.5)), -3, 3)` with `Lw = exp(mean(log(1e-4 + L)))` (Reinhard key)
  - blacks/whites: push P0.5 toward ~0.02 and P99.5 toward ~0.95 after exposure
  - contrast: `σ = std(log2 L)`, `contrast = clamp((2.5 - σ) / 2.5, -1, 1) · 40` (tame; flat images gain, punchy ones lose)
  - shadows: mass below 2^-4 over 25 % lifts; highlights: mass above 0.7 over 5 % recovers (`(m - t) · 400`, clamped, then scaled down for subtlety)
  - white balance: shades-of-gray (Minkowski p = 6, clipped and very dark pixels excluded), blended 50/50 with as-shot for RAW, clamped
  - vibrance toward mean chroma ≈ 30 (CIELAB), skin hues 20–50° get half weight, cap 25 with a face
  - subject mode: exposure metered 70 % on the subject mask; fg clarity +10, bg exposure -0.3 EV and saturation -10
  All constants are starting points to tune on real a6700 files.
- **Subject masks** from Vision: `VNGenerateForegroundInstanceMaskRequest` (union of instances, `generateScaledMaskForImage`), fallback `VNGeneratePersonSegmentationRequest`, then attention saliency (heat map, upscaled). Feathered with a Gaussian blur. Not stored as pixels: the recipe stores only the adjustments, the mask is recomputed and cached in memory. The foreground request has no simulator implementation.

## Consequences
- Recipe v2 (CONTRACTS §1). Stored v1 recipes upgrade on read.
- Previews and export stay one code path, radii scale with image size.
- Subject quality must be checked on the iPhone; the simulator only exercises the fallbacks.
- Not done here: tap to pick a single subject instance. HDR, the live Metal view and edge-aware masks followed in 0008 (which replaces the blur-difference local contrast and the Gaussian highlight/shadow mask described above).
