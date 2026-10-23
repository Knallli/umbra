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

## Testing on the device

Follow Expo's development-build flow. Test on Simon's real iPhone ("iPhone von Simon", UDID `00008150-000E4CA83A87801C`, team `Y672X6ZHBP`) by default.

1. **Dev build on the iPhone.** Rebuild only after native changes (new native dependency, `modules/`, `app.json` plugins or infoPlist):
   ```bash
   bunx expo run:ios --device 00008150-000E4CA83A87801C   # local, Debug + expo-dev-client
   bunx eas-cli build --profile development --platform ios  # cloud alternative
   ```
   CocoaPods needs `LANG=en_US.UTF-8` in non-interactive shells. `expo run:ios --device` keeps running after it installs and launches the app (last line "Connecting to: …"), so start it in a terminal tab, not as a background task that waits to exit.
2. **Daily loop: JS changes only, no rebuild.** Start Metro with the Expo MCP local capabilities. The dev client on the phone (same Wi-Fi) connects and Fast Refresh applies changes:
   ```bash
   EXPO_UNSTABLE_MCP_SERVER=1 bun expo start
   ```
   Restart the MCP connection after starting or stopping the dev server.
3. **Screenshots and UI automation.** Use the Expo MCP tools `automation_take_screenshot`, `automation_tap`, `automation_find_view` (prefer `testID`s) and `collect_app_logs`. Expo supports these only on the **iOS simulator**, not on physical iPhones. Agents verify UI there and say so. Anything touching hardware stays on the iPhone, checked by Simon: USB-C camera import, RAW from the a6700, performance, Photos, Immich over the network.
4. **Release / TestFlight:** `bunx eas-cli build --profile production --platform ios`, then `bunx eas-cli submit`.

Expo CLI must be logged in with the same account as the Expo MCP (`bunx expo login`).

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
