# image-engine

Local Expo native module (iOS only): Core Image render pipeline, auto-enhance (Vision + Core Image), ImageIO metadata.
Types follow `docs/CONTRACTS.md` §1 and §2.

## API

```ts
import { render, autoEnhance, readMetadata } from 'image-engine';

render(srcUri, recipe | null, { format: 'jpeg' | 'heif', maxDimension?, quality? = 0.9, destUri? }): Promise<string> // file:// URI
autoEnhance(srcUri): Promise<Partial<Recipe>>   // non-neutral slider fields only, never crop
readMetadata(srcUri): Promise<PhotoMetadata>
```

`srcUri` may be a `file://` URI or plain path (security-scoped URLs are opened/closed around the call).
`.arw`/`.dng` (case-insensitive) go through `CIRAWFilter`; everything else through `CIImage(contentsOf:)` with orientation applied.
Errors reject with `ERR_DECODE`, `ERR_ENCODE` or `ERR_IO`. Calls run on Expo's background async queue.
Default destination: `<caches>/image-engine/<uuid>.jpg|heic`.

## Pipeline order (neutral stages are skipped)

1. exposure: `CIExposureAdjust` EV
2. temperature/tint: `CITemperatureAndTint`, neutral 6500K, target `6500 - temperature*30` K, tint y = `-tint` (warm = lower target; positive tint = magenta, verified empirically)
3. highlights/shadows: `CIHighlightShadowAdjust`, highlightAmount `1 + highlights/100` for negative values, shadowAmount `shadows/100`. Positive highlights are a mild boost inside the tone LUT.
4. tone: one 256-entry 1D LUT via `CIColorCurves` (gamma-encoded sRGB domain so 0.5 is perceptual mid-grey): whites, blacks, positive highlights, contrast (smoothstep S-curve blended by contrast), then the user curve (Fritsch-Carlson monotone cubic)
5. HSL: 32^3 `CIColorCubeWithColorSpace` (sRGB), only if any HSL value is non-zero. Band centres red 0, orange 30, yellow 60, green 120, aqua 180, blue 240, purple 270, magenta 300 with cosine falloff. h: up to +/-30 deg, s: scale 0..2, l: +/-0.3 weighted by saturation
6. vibrance: `CIVibrance` amount `vibrance/100`
7. saturation: `CIColorControls` saturation `1 + saturation/100`
8. straighten (positive angle = clockwise on screen), scale-to-fill crop of the largest same-aspect rect, then crop by the normalized rect (recipe y is top-left based)
9. resize: `CILanczosScaleTransform` to `maxDimension` (never upscales)
10. encode via ImageIO: Display P3 for RAW / wide-gamut sources, else sRGB. EXIF, TIFF and GPS are copied, orientation reset to 1.

## autoEnhance mappings

- `CIHighlightShadowAdjust.inputShadowAmount * 100` -> `shadows`
- `CIVibrance.inputAmount * 100` -> `vibrance` (capped at +25 if Vision finds a face; saturation never set)
- `CIToneCurve` points 0..4 -> `curve` (end points pinned to [0,0]/[1,1]; omitted if ~identity)
- `CITemperatureAndTint`: inverse of the render mapping. `CIFaceBalance` (approximate): `(inputWarmth - 0.5) * 60 * inputStrength` -> `temperature`
- exposure: mean luminance (`CIAreaAverage`, sRGB-encoded) towards 0.45, `2.2 * log2(0.45 / mean)` EV, clamped +/-1.5, skipped if < 0.1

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
