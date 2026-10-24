# image-engine

Local Expo native module (iOS only): Core Image render pipeline, auto-enhance (Vision + Core Image), ImageIO metadata.
Types follow `docs/CONTRACTS.md` §1 and §2.

## API

```ts
import { render, autoEnhance, histogram, subjectMask, readMetadata, analyze, maskEncode, maskFromPrompts, modelStatus, downloadModel, deleteModel, ImageEngineView } from 'image-engine';

render(srcUri, recipe | null, { format: 'jpeg' | 'heif', maxDimension?, quality? = 0.9, destUri?, hdr? }): Promise<string> // file:// URI; hdr = HEIF + ISO gain map (RAW with extra range)
<ImageEngineView src recipe showOriginal? hdr? histogram? style onRendered onHistogram />  // live Metal preview, contain-fit, no files
autoEnhance(srcUri, { subject? }): Promise<Partial<Recipe> & { scene? }>   // non-neutral slider fields only, never crop; scene is not a recipe field
histogram(uri): Promise<Histogram>
subjectMask(srcUri, { maxDimension? }): Promise<SubjectMask | null>
readMetadata(srcUri): Promise<PhotoMetadata>
analyze(srcUri): Promise<PhotoAnalysis>
```

`srcUri` may be a `file://` URI or plain path (security-scoped URLs are opened/closed around the call).
`.arw`/`.dng` (case-insensitive) go through `CIRAWFilter`; everything else through `CIImage(contentsOf:)` with orientation applied.
Errors reject with `ERR_DECODE`, `ERR_ENCODE` or `ERR_IO`. Calls run on Expo's background async queue.
Default destination: `<caches>/image-engine/<uuid>.jpg|heic`.

## Pipeline order (neutral stages are skipped; see CONTRACTS §2, ADR 0007 and 0008)

1. decode: RAW via `CIRAWFilter` (decoder version 9 / 9DNG when offered) with exposure, white balance (`neutralTemperature`/`neutralTint`, as-shot plus recipe offset: temperature +100 = -50 mired, tint x 0.3), highlight recovery (iOS 26, if supported), lens correction (if supported) and noise/colorNoise on top of the decoder default (luminance falls back to `CINoiseReduction` if the decoder has no control). Other files: `CIImage`, then `CIExposureAdjust` and `CITemperatureAndTint`. Preview-size decodes (<= 3000 px) are materialized (extended linear sRGB, half float) and cached for the last 2 sources, plus the untouched decode for compare; the decoder is only re-run when exposure/temperature/tint/noise/edr change.
2. linear float: highlights/shadows (gain masked by a guided-filter base of the encoded luma; negative highlights down to -2 EV, shadows +1.6/-1.2 EV), dehaze (dark channel from the 512 px proxy, cached; negative = mix toward grey), clarity (box radius 2.5 % of the short side) and texture (0.4 %): detail = encoded luma minus guided-filter base, applied as a luminance gain (`Kernels.swift`, Metal kernels compiled at runtime)
3. tone: 256-entry 1D LUT via `CIColorCurves` (whites, blacks, positive highlights, contrast, user curve); values above 1 pass through
4. HSL cube, then color grading cube (Display P3, extrapolating), vibrance, saturation
5. subject: fg/bg adjusted separately (bg incl. blur) and blended with the feathered Vision mask; skipped when no mask exists
6. straighten + crop, then vignette (radial gradient exposure), sharpen (`CISharpenLuminance`, radius 0.12 % of the short side), grain (`CIRandomGenerator`, position-deterministic, soft light, midtone weighted)
7. resize (`CILanczosScaleTransform`, never upscales), encode via ImageIO (Display P3 for RAW / wide-gamut, else sRGB; EXIF/TIFF/GPS copied, orientation 1). `hdr`: second build with `extendedDynamicRangeAmount = 1`, `writeHEIFRepresentation(options: [.hdrImage])`.

`Pipeline.build` (steps 1-6) is shared by `render` and `ImageEngineView`.

## ImageEngineView

`CAMetalLayer` + `CIRenderDestination` on one shared Metal `CIContext` (`cacheIntermediates`). Props only write a snapshot; one job on `ImageEngineModule.queue` renders the newest one (drag updates are dropped, not queued). Decodes at the view's pixel size, draws contain-fit over the view's `backgroundColor`. `hdr` + `UIScreen.potentialEDRHeadroom > 1` (RAW): decode with extended range, `CIToneMapHeadroom` (assumed source headroom 4) to `currentEDRHeadroom`, `rgba16Float` layer in extended linear Display P3. `onRendered` `{aspect, width, height, headroom}` when the aspect or headroom changes; `onHistogram` (only with `histogram`) from `CIAreaHistogram` + a clip mask average, at most every 100 ms.

## Other functions

- `histogram(uri)`: 64 bins r/g/b/luma of the image (<= 512 px, sRGB), tallest bin = 1, plus clip fractions.
- `analyze(src)`: culling signals on a <= 1024 px decode: Vision aesthetics, face quality and eye openness, re-blur sharpness on the subject region, feature print. Each step is independent; failures are listed in `failed`. See `docs/adr/0009-smart-culling.md`.
- `subjectMask(src, { maxDimension? = 1600 })`: Vision foreground instances, person segmentation, attention saliency. Grayscale PNG in caches + normalized top-left box, or `null`. The foreground request does not run in the simulator.
- `autoEnhance(src, { subject? })`: own histogram analysis on a linear proxy (ADR 0007), only non-neutral fields, exposure to 2 decimals, others integers; with `subject` also a mild `subject` object when a mask was found. Also returns `scene` (Vision classification, ADR 0013) and tunes the metering per scene.

- `maskEncode(src)` / `maskFromPrompts(src, prompts)`: tap-to-select masks with SAM 2.1 Tiny (pipeline step after subject, `recipe.masks`). `modelStatus/downloadModel/cancelModelDownload/deleteModel(id)` + `onModelProgress` manage the on-demand models listed in `models.json` (Application Support, excluded from backup). See `docs/adr/0010-tap-to-select-masks-and-on-demand-models.md`.

## Manual test

```sh
bunx expo prebuild -p ios --clean
# CocoaPods is the global Homebrew install (no Gemfile); prebuild runs `pod install` itself.
# Manual: cd ios && LANG=en_US.UTF-8 pod install
bunx expo run:ios                   # dev build; Expo Go cannot load this module
```

In a dev screen: pick an `.ARW` and a `.JPG` (e.g. via document picker), then
`await readMetadata(uri)` (check size, date, lens, shutter), `await autoEnhance(uri)`,
`await render(uri, null, { format: 'jpeg', maxDimension: 2048 })` and open the returned URI in `expo-image`.
Then render with a recipe (e.g. `{...NEUTRAL_RECIPE, exposure: 1, crop: {x:.1,y:.1,w:.5,h:.5,angle:5,aspect:'free'}}`) and check orientation, no empty corners, and EXIF in the output.

Jest: `jest.mock('image-engine')` picks up `__mocks__/index.ts`.
