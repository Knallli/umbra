# 0009: Smart culling on device

## Status
Accepted

## Context
Sorting 500 frames after a shoot is the slowest part of photography. Cloud tools do it after upload; Umbra can do it at import, offline, with Vision (ADR 0002). Signals wanted: soft focus, closed eyes, bursts and the best frame of a burst.

## Decision
- `ImageEngine.analyze` (Swift) reads a <= 1024 px decode and returns raw signals; all thresholds and the best-of-burst choice live in TypeScript (`src/features/culling`) so they are testable and tunable without a native rebuild. Contract: CONTRACTS.md §2, §3, §9.
- Aesthetics: `VNCalculateImageAestheticsScoresRequest` (iOS 18), `overallScore` -1..1 and `isUtility`.
- Faces: `VNDetectFaceLandmarksRequest` plus `VNDetectFaceCaptureQualityRequest` on the same observations. Eyes: aspect ratio of the eye contour (height perpendicular to the corner-to-corner axis, over its length, in pixels); < 0.18 = closed. Faces under 4 % of the image height are not judged.
- Sharpness: re-blur method. Variance of the Laplacian was tried first as asked, on the region against a half-resolution version of itself, but it is not monotonic in blur (heavy blur raised the ratio again). The re-blur measure `1 - gradientEnergy(blur(I)) / gradientEnergy(I)` is monotonic, and because it is a fraction of the region's own energy, contrast, exposure and scene cancel out, which is the normalisation the Laplacian variance would have needed against the whole image. Measured on real photos at 1024 px: sharp 0.2..0.5, blurred with sigma 0.7 px about 0.1, sigma >= 1.2 px < 0.05. Scaled by 1/0.3 and capped at 1. Region: largest face, else attention saliency, else the central half, so shallow depth of field does not read as blur. Limit: heavy noise is removed by the extra blur too and reads as sharp.
- Burst grouping: `VNGenerateImageFeaturePrintRequest` vectors compared with the Euclidean distance (the metric of `computeDistance`) in TypeScript; chain linking of consecutive frames <= 2 s apart.
- Nothing is ever deleted; the only automatic action is a one-tap, undoable `reject` flag.

## Consequences
- Each Vision step can fail on its own (the simulator lacks some models); missing fields mean unknown and are never treated as bad.
- Analysis shares the engine's serial queue, so an edit preview may wait behind one analysis (~0.1-0.3 s).
- Photos that exist only in Immich (no local original) are not analysed.
- Bumping `Culling.version` re-analyses everything; the best-of-burst weights can change without it.
