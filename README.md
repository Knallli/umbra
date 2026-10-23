# Umbra

Umbra is a small, fast iPhone app for photographers who shoot with a Sony a6700. Import RAW and JPEG over USB-C, cull with stars and picks, edit on-device (Auto-Enhance, light, color, curves, HSL, presets), export, and back everything up to your own Immich server. German UI, iOS 18+, no telemetry, no account, no paywall.

## Setup

Requires macOS with Xcode, Node 26 (`.nvmrc`), bun and an iPhone or simulator on iOS 18+.

```bash
nvm use
bun install
bunx expo run:ios
```

Native code lives in `modules/image-engine`, so Expo Go does not work; use the dev build above.

### Camera

Set the camera to USB connection "Mass Storage (MSC)", connect it to the iPhone with a USB-C cable, then pick the camera's DCIM folder in the Import tab.

### Immich

1. In Immich open Account Settings, API Keys, create a key.
2. Grant these permissions: `asset.upload`, `asset.read`, `asset.download`, `album.create`, `album.read`, `albumAsset.create` (see `docs/CONTRACTS.md` section 5).
3. In Umbra open Einstellungen, enter the server URL and the key, pick a mode (off, manual, auto).

## Docs

- [PRD](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Contracts](docs/CONTRACTS.md)
- [Design language](docs/DESIGN_LANGUAGE.md)
- [Roadmap](docs/ROADMAP.md)
- [PTP/IP spec draft](docs/PTPIP.md)
- [Decisions](docs/adr/)

## Development

`bun run check` runs typecheck, lint and tests. See `CLAUDE.md` for conventions.
