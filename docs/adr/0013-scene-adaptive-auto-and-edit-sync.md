# 0013: Scene-adaptive Auto and edit sync

Status: accepted, 2026-10-24 (extends 0007)

## Context
`autoEnhance` (ADR 0007) meters every photo toward the same targets. A night shot gets lifted to a daylight key, snow turns grey, a sunset loses its colour. And copying an edit between photos of one series copies absolute values, which is wrong when the exposure or light differs slightly from shot to shot.

## Decision
- **Scene detection.** `AutoEnhance.classify` returns one scene per photo, using `VNClassifyImageRequest` on the 512 px proxy (no download), the largest face area (`VNDetectFaceRectanglesRequest`) and the log-average luminance. The scene is returned next to the patch (`scene`), is not stored in the recipe and is recomputed on every Auto.
- **Mapping.** Rules run in this order, the first match wins (confidence = Vision's, best of the listed identifiers):

  | Scene | Rule |
  |---|---|
  | night | log-average luminance < 0.02, or `night_sky`, `fireworks`, `nightclub`, `moon` >= 0.3 |
  | sunset | `sunset_sunrise` >= 0.3 |
  | snow | `snow`, `glacier`, `iceberg`, `ice`, `beach`, `snowboarding`, `winter_sport` >= 0.4 |
  | portrait | largest face >= 3 % of the frame, or `people`, `baby`, `child`, `adult`, `bride`, `groom` >= 0.6 |
  | food | `food`, `dessert`, `fruit`, `vegetable`, `seafood`, `rice`, `frozen_dessert`, `wedding_cake` >= 0.4 |
  | architecture | `building`, `cityscape`, `skyscraper`, `tower`, `bridge`, `monument`, `castle`, `house_single`, `belltower`, `clock_tower`, `lighthouse`, `street`, `interior_room`, `living_room` >= 0.4 |
  | landscape | `mountain`, `forest`, `lake`, `ocean`, `water_body`, `waterfall`, `canyon`, `cliff`, `hill`, `desert`, `sky`, `blue_sky`, `cloudy`, `garden`, `rice_field` >= 0.4 |
  | general | none of the above |

  (Night, sunset and snow are lighting conditions that dominate the metering, so they win over subject-type scenes.)
- **Metering per scene** (`AutoEnhance.tuning`, `general` = unchanged):

  | Scene | Tweaks |
  |---|---|
  | night | key 0.09 (was 0.18), shadow lift x0.3, white balance x0.5, no dehaze, noise and colour noise 20 |
  | snow | key 0.30, white balance x1.2 with deadzone 6 (toward neutral), no dehaze (snow has a bright dark channel) |
  | sunset | white balance x0.3 with deadzone 40 (keeps the warmth), vibrance +10 (cap 50) |
  | landscape | vibrance +8, clarity +8, dehaze 5..20 |
  | portrait | contrast x0.5, white balance x0.5, temperature +4, vibrance cap with a face 15 (was 25) |
  | food | temperature +4, saturation +6, vibrance +6 |
  | architecture | clarity +8, deadzone 8 (neutral white balance) |

  Tint on every scene: deadzone 8, cap +-20. With a face of >= 3 % of the frame, skin-hue pixels are left out of the shades-of-gray estimate (skin is not gray and dominates the mean).
- **UI.** The Auto panel shows "Erkannt: <Szene>". The Looks strip puts 2 to 3 looks recommended for the scene first, tagged "Empfohlen" (`RECOMMENDED_LOOKS` in `looks.ts`).
- **Edit sync.** The editor copies the current recipe plus the auto result of that photo; the library selection pastes with a sheet of groups (CONTRACTS section 1b). With "re-meter", metered fields keep the user's offset from auto: `target = targetAuto + (source - sourceAuto)`. Crop, masks and lens blur are never pasted. Sequential through `saveEdit` with progress and cancel.

## Consequences
- Scene detection costs one Vision classification (tens of ms on the proxy); the thresholds are heuristics and misclassification only changes the tuning, not the recipe structure.
- Re-metering assumes the auto result is a stable baseline: two photos with the same offset from auto get the same relative look, but a wrong auto on one photo carries over.
- Pasting runs a full-resolution render per photo, like batch presets.
