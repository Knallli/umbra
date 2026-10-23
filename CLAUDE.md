# Umbra

iOS-only Expo app (SDK 58, React Native) for the Sony a6700: import photos from the camera over USB-C, browse and rate them, edit non-destructively and on-device, back up to a self-hosted Immich server. German UI, no telemetry.

Read first: `AGENTS.md` (Expo rules, docs lookup) and `docs/CONTRACTS.md` (source of truth for interfaces). Background: `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DESIGN_LANGUAGE.md`, `docs/adr/`.

## Commands

```bash
bun run typecheck | lint | test   # individual checks
bun run check                     # all three, run before finishing a task
bunx expo run:ios                 # build + run (dev client, native module needs it)
bunx expo prebuild -p ios --clean # regenerate ios/
cd ios && pod install          # only if pods are out of sync (CocoaPods via Homebrew)
```

## Structure

```
src/app/            expo-router screens only (routes in CONTRACTS.md §6)
src/features/       import, library, editor, immich, settings: logic + feature UI
src/lib/            db, settings, file helpers, shared utilities
src/design/         tokens.ts and UI primitives
src/i18n/de.ts      all UI strings
modules/image-engine/  Swift native module (Core Image, Vision, ImageIO)
docs/               PRD, architecture, contracts, ADRs, PTP/IP spec
```

## Rules

- UI strings German only, in `src/i18n/de.ts`. Code and comments English.
- Colors, spacing, radii, type, motion only from `src/design/tokens.ts`.
- Never edit `ios/` by hand; it is generated. Change `app.json` or config plugins.
- Contracts first: change `docs/CONTRACTS.md`, then the code.
- Prefer Expo modules over third-party packages; install with `bunx expo install`.
