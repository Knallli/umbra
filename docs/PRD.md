# Umbra: Product Requirements

## Problem
Getting photos off a Sony a6700 and onto a phone is slow and clumsy. Sony's Creators' App is limited, needs Wi-Fi pairing and downscales or skips RAW. Editing on the phone means jumping between apps, and backing up to a self-hosted server is a manual extra step.

## Target user
One person: a hobby/enthusiast photographer with an a6700 and an iPhone 15 or newer who shoots RAW+JPEG, self-hosts Immich, and wants to import, cull, edit and back up from the phone without a computer. German speaking. No team, no cloud, no account.

## Goals
- Import a card's worth of RAW+JPEG over USB-C in one pick of a folder.
- Cull fast: stars, pick/reject, albums, EXIF at a glance.
- Edit well on-device, non-destructively, with a good one-tap Auto-Enhance.
- Back up originals and edits to Immich automatically or on demand; optionally free phone storage safely.
- Feel native, quiet and photo-first (see DESIGN_LANGUAGE.md).

## Non-goals
- Other cameras, Android, iPad layouts, localization beyond German.
- Social features, cloud sync, accounts, subscriptions, ads, telemetry.
- Replacing a full RAW developer (no local adjustments or masks in MVP).
- Video.

## Constraints
iPhone only, iOS 18+, German UI only, TestFlight distribution, no paywall, no telemetry.

## MVP scope

| Area | Included |
|------|----------|
| Import | USB-C, camera in USB mode "Mass Storage (MSC)", folder picked with the iOS document picker; RAW (ARW) + JPEG pairing; de-dupe |
| Library | Grouped by shooting day; stars; pick/reject; albums; EXIF panel |
| Editor | Auto-Enhance (on-device), light and color, crop and straighten, tone curve, HSL, presets/looks |
| Batch | Apply preset, batch export |
| Export | JPEG, HEIF, original RAW; share sheet; setting "Also save to Photos" |
| Wi-Fi import (primary) | Pair with the a6700 over SSH (Access Authentication), BLE-assisted connection setup, import all new or pick from a card browser, RAW optional; USB-C mass storage as fallback (docs/PTPIP.md) |
| Auto-pull | While the app is open (and the camera is reachable on the home network, or switched on with BLE): thumbnail rows for new shots, optionally the originals too; storage badge per photo (camera / iPhone / cloud); RAW edits fetch the original from Immich or the camera first (ADR 0012) |
| GPS | Push the iPhone location to the camera over BLE so photos are geotagged |
| Immich | API-key auth; upload originals on import and edits on save; modes off/manual/auto; Wi-Fi only toggle; album setting none/fixed/per session; optional "offload originals" (local delete only after server checksum verification, rehydrate on demand) |

## Later
- True background pull (BLE wake while the app is closed), see ADR 0012
- Remote shutter and live view
- Remote camera settings
- AI retouching: skin retouch, background blur/remove, eyes/teeth

## Success criteria
Personal-use quality bar, no analytics:
- 500 mixed RAW+JPEG files import without a crash and without duplicates on re-import.
- Grid scrolls at 60 fps with 10k photos.
- Edit preview responds to a slider within one frame at preview size.
- No original is deleted locally without a verified server checksum.

## Risks
- Document-picker access to a USB drive may behave differently across iOS versions (ADR 0004).
- Core Image RAW rendering of ARW from the a6700 needs on-device validation.
- Immich API changes between server versions.
- Wi-Fi remote needs real hardware testing (PTPIP.md open questions).
