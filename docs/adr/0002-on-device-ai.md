# 0002: On-device AI only

## Status
Accepted

## Context
Auto-Enhance and later retouching (skin, background, eyes/teeth) could run in a cloud service or on the phone. The app promises no telemetry and no account, and photos are private. iPhone 15+ has a capable Neural Engine and GPU; Core Image and Vision cover the needed building blocks.

## Decision
All analysis and rendering runs on device with Core Image, Vision and Core ML. No photo data leaves the phone except to the user's own Immich server. Auto-Enhance outputs plain recipe values (see CONTRACTS.md section 2), so its result is editable and deterministic.

## Consequences
- Works offline, no running cost, no privacy policy burden.
- Quality is bounded by what fits on device; heavy models (M3) must be small and lazy-loaded.
- Performance work (downscaled previews, off-main-thread rendering) is a first-class concern.
