# Roadmap

## M0: Foundation
Project, contracts and tooling are in place.
- Expo SDK 58 app builds and runs on a device with a dev client.
- CONTRACTS.md, design tokens, German string file, SQLite migrations, settings store exist.
- `image-engine` native module builds; `render`, `readMetadata` work on one ARW and one JPEG.
- CI runs typecheck, lint, tests on every push.

Exit: `bun run check` passes; a JPEG renders through `image-engine` with a neutral recipe on device.

## M1: MVP
Everything in the PRD MVP table.
- Import with pairing and de-dupe; library by day; ratings, flags, albums, EXIF.
- Editor with Auto-Enhance, light/color, crop/straighten, curve, HSL, presets; batch preset and export.
- Export JPEG/HEIF/RAW, share sheet, "Also save to Photos".
- Immich upload (off/manual/auto, Wi-Fi only, album modes) and verified offload with rehydrate.

Exit:
- 500-file import, re-import yields zero duplicates.
- A full card (about 1000 files) imports from a6700 in MSC mode on an iPhone 15.
- Edit, export and Immich upload round trip verified against a real server; offload refuses on checksum mismatch (tested).
- TestFlight build installed and used for one real shoot without data loss.

## M2: Wi-Fi and remote
Per docs/PTPIP.md and ADR 0001.
- PTP/IP client connects to the a6700, lists and downloads files.
- Remote shutter with live view; basic remote settings (ISO, aperture, shutter, EV).
- Optional GPS push to camera over BLE.

Exit: open questions in PTPIP.md answered on hardware; 20 consecutive remote captures succeed; live view at 10 fps or better on home Wi-Fi.

## M3: AI retouching
On-device only (ADR 0002).
- Skin retouch, background blur/remove, eyes/teeth.
- Background auto-import where iOS permits.

Exit: each tool processes a 26 MP image in under 3 s on iPhone 15 and is fully undoable as part of the recipe or a linked layer.

## M4: Polish and App Store
- Accessibility audit (VoiceOver, Dynamic Type), performance pass, onboarding hints.
- App Store assets, privacy label (no data collected), review submission.

Exit: no known data-loss bugs; accessibility checklist in DESIGN_LANGUAGE.md fully passed; app approved or TestFlight external beta running.
