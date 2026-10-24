# 0008: Metal preview view, RAW 9, HDR, edge-aware local ops

Status: accepted, 2026-10-24 (extends 0007)

## Context
The editor preview was a 1600 px JPEG file per slider change (render, encode, decode, show), the histogram a second file read. Highlights/shadows and clarity used Gaussian blur masks (halos at edges). HDR was not supported. RAW tint was too strong (±100 = ±100 decoder tint units of ±150).

## Decision
- **RAW decoder 9.** `CIRAWFilter.decoderVersion` is set to `CIRAWDecoderVersion9` (`…9DNG` for DNG) if it is in `supportedDecoderVersions`, otherwise left at the default. It is set before reading the as-shot defaults and the `is…Supported` flags, which are read per decoder version. The cache key does not change (the version is fixed per file type), so v9 runs once per working size and parameter set. If the decoder reports luminance noise reduction unsupported, `noise` is applied after the decode with `CINoiseReduction`; colour noise falls back to a chroma-only blur (`chromaSmooth` kernel); on the a6700 files v9 reports luminance NR supported, colour NR, detail and moiré unsupported.
- **Live view.** `ImageEngineView` (ExpoView, `CAMetalLayer`, `CIRenderDestination`) draws `Pipeline.build(...)` (decode cache + recipe, the code `render()` uses) at the drawable size. One Metal-backed `CIContext` with `cacheIntermediates` is shared by the views. Work runs on `ImageEngineModule.queue` (the decode cache is only touched there), updates are coalesced (props write a "latest" slot, one queued job draws it). The histogram is computed on the GPU (`CIAreaHistogram` + a clip-mask average) from the drawn image and sent throttled to 10/s.
- **HDR.** On a screen with `potentialEDRHeadroom > 1` and `hdr` on, RAW is decoded with `extendedDynamicRangeAmount = 1`, drawn into an `rgba16Float` layer with `wantsExtendedDynamicRangeContent` (extended linear Display P3) and tone-mapped by `CIToneMapHeadroom` to `currentEDRHeadroom` (source headroom assumed 4, see Consequences). Export: HEIF + ISO gain map through `writeHEIFRepresentation(options: [.hdrImage])`; SDR base from the decoder at amount 0, HDR image at amount 1. Settings `exportHdr` (default false).
- **Working space.** Scene-referred local ops (highlights/shadows, dehaze, clarity, texture) run in extended linear float after the cached decode; whites/blacks/contrast/curve stay a LUT in the encoded domain; colour cubes are in Display P3 with extrapolation. `CIRAWFilter.linearSpaceFilter` is not used: a filter chain inside the decoder would invalidate the decode cache on every slider change. OKLab was not adopted (P3 cubes avoid the clipping, hue band meanings stay).
- **Edge-aware filtering.** The SDK has no guided/bilateral filter, so a self-guided filter (He et al.) is built from `CIBoxBlur` and two Metal kernels compiled at runtime (`CIKernel.kernels(withMetalString:)`, no build flags): a = var/(var+eps), b = (1-a)·mean on a downsampled copy, upsampled, q = a·I + b. Highlights/shadows use it as the luminance mask; clarity/texture use detail = I − q.
- **RAW tint** is scaled by 0.3 before `neutralTint` (±100 → ±30 units; 0.5 was still extreme purple on the a6700 test file).

## Consequences
- Slider ranges and recipe are unchanged (CONTRACTS §1). The look shifts slightly: clarity/texture run before the tone LUT, masks are edge-aware.
- Source headroom for the tone map is a constant; tune on a real HDR screen.
- The runtime Metal kernels need a Metal-backed context that supports dynamic libraries (all iOS 18 devices, simulator on Apple silicon).
- HDR display and gain-map export can only be judged on the iPhone.
