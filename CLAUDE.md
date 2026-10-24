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

1. **Dev build on the iPhone, over Wi-Fi.** The iPhone is paired with this Mac over the network (`xcrun devicectl list devices` shows it as connected, transport `localNetwork`), so builds install without a cable; same Wi-Fi as the Mac required. Re-pair once via USB + Xcode › Devices › "Connect via network" if it drops. Rebuild only after native changes (new native dependency, `modules/`, `app.json` plugins or infoPlist):
   ```bash
   bunx expo run:ios --device 00008150-000E4CA83A87801C   # local, Debug + expo-dev-client
   bunx eas-cli build --profile development --platform ios  # cloud alternative
   ```
   CocoaPods needs `LANG=en_US.UTF-8` in non-interactive shells. After adding an entitlement (app.json `ios.entitlements`), if signing fails with "Team Provisioning Profile: * does not support …", build once with `xcodebuild -workspace ios/Umbra.xcworkspace -scheme Umbra -destination 'id=<UDID>' -allowProvisioningUpdates DEVELOPMENT_TEAM=Y672X6ZHBP build` so Xcode creates the app-specific profile. `expo run:ios --device` keeps running after it installs and launches the app (last line "Connecting to: …"), so start it in a terminal tab, not as a background task that waits to exit.
2. **Daily loop: JS changes only, no rebuild.** Start Metro with the Expo MCP local capabilities. The dev client on the phone (same Wi-Fi) connects and Fast Refresh applies changes:
   ```bash
   EXPO_UNSTABLE_MCP_SERVER=1 bun expo start
   ```
   Restart the MCP connection after starting or stopping the dev server.
3. **Screenshots and UI automation.** Use the Expo MCP tools `automation_take_screenshot`, `automation_tap`, `automation_find_view` (prefer `testID`s) and `collect_app_logs`. Expo supports these only on the **iOS simulator**, not on physical iPhones. Agents verify UI there and say so. Anything touching hardware stays on the iPhone, checked by Simon: USB-C camera import, RAW from the a6700, performance, Photos, Immich over the network.
4. **Driving the real iPhone (agents).** Expo's automation is simulator-only, so the iPhone is driven through Appium's WebDriverAgent (XCUITest) over Wi-Fi with `bun scripts/iphone.ts`:
   ```bash
   bun scripts/iphone.ts start        # launch WDA on the iPhone (iPhone unlocked), prints its URL
   bun scripts/iphone.ts launch       # (re)start Umbra
   bun scripts/iphone.ts tree [text]  # visible elements: type "testID | label" @x,y (points)
   bun scripts/iphone.ts tap <testID|label|x,y>
   bun scripts/iphone.ts type <testID> <text>
   bun scripts/iphone.ts screenshot   # PNG path under .tools/screens/ (3x pixels), then Read it
   bun scripts/iphone.ts swipe up|down|left|right · home
   ```
   Prefer `tree` + `tap <testID>` over screenshots. One-time setup (already done; repeat after Xcode/iOS updates or when the 7-day signing expires): `git clone --depth 1 --branch v16.15.3 https://github.com/appium/WebDriverAgent .tools/WebDriverAgent`, then `xcodebuild build-for-testing -project .tools/WebDriverAgent/WebDriverAgent.xcodeproj -scheme WebDriverAgentRunner -destination 'id=<UDID>' -allowProvisioningUpdates DEVELOPMENT_TEAM=Y672X6ZHBP PRODUCT_BUNDLE_IDENTIFIER=de.rahns.WebDriverAgentRunner -derivedDataPath .tools/wda-build`. In camera smartphone mode the iPhone joins the camera's Wi-Fi, so WDA and Metro are unreachable until it is back on the home network. Simon still handles the camera itself (power, menus, pairing prompts) and enters camera credentials.
5. **Release / TestFlight:** `bunx eas-cli build --profile production --platform ios`, then `bunx eas-cli submit`.

Expo CLI must be logged in with the same account as the Expo MCP (`bunx expo login`).

## Build speed (agents)

A full app build from a fresh DerivedData takes ~10 min; an incremental module build takes seconds. Rules:

- **Native compile check = module scheme, not the app.** Each native module has its own pod scheme (`ImageEngine`, `CameraLink`):
  ```bash
  LANG=en_US.UTF-8 xcodebuild -workspace ios/Umbra.xcworkspace -scheme ImageEngine -configuration Debug \
    -destination 'id=5060A22C-241A-4856-AE28-47E87DA811FF' \
    -quiet COMPILER_INDEX_STORE_ENABLE=NO build 2>&1 | grep -E "error:|warning:.*modules/"
  ```
- **One shared, persistent DerivedData: Xcode's default** (no `-derivedDataPath`), the same one `expo run:ios` uses, so it stays warm. Never a fresh or per-agent path (that rebuilds React Native from scratch). Only one xcodebuild at a time.
- **Concrete destination** (`id=<UDID>`), never `generic/platform=…` (builds every architecture).
- `-quiet` and `COMPILER_INDEX_STORE_ENABLE=NO` always; filter output with grep instead of reading full logs.
- **Full app build only when installing** (to the simulator or iPhone), with the default DerivedData; JS-only changes never need a build (Metro Fast Refresh).
- Don't `prebuild --clean` or `pod install` unless native dependencies or config plugins changed.
- **Builds run in the foreground** with a long timeout (up to 600000 ms); an incremental app build fits easily. Never start a build in the background and then wait for it, and never "wait on a build log": if no xcodebuild process is running (`pgrep -fl xcodebuild`), there is nothing to wait for — continue.
- Short `sleep` (a few seconds, e.g. waiting for a UI to settle) is fine; never long sleeps or sleep loops to wait for builds. Prefer real output.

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
