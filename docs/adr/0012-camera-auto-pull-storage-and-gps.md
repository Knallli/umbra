# 0012: Camera auto-pull, storage locations and efficient GPS

## Status
Accepted

## Context
Simon wants new photos to appear without importing by hand, to see per photo where it is stored, edits that never fail for a missing original, and a GPS link that does not drain the battery. The PRD listed background auto-import as a non-goal; it is now wanted.

## Decision
- **Storage locations.** `photos.camera_seen_at` (epoch ms the file was last seen on the card) joins `local_uri`, `photos_asset_id` and `immich_asset_id`. `storageOf` derives camera / iPhone / Photos / cloud; the grid badges only photos without an original on the iPhone, the viewer shows the full line and "zuletzt auf der Kamera gesehen". Keeping the flag fresh costs nothing: every card listing updates it.
- **Camera-only rows.** Auto-pull inserts library rows for new shots from the camera's own thumbnail (PTP 0x923E, already used by the card browser) with `local_uri` NULL. Cheap, quick, and the library is complete before any big download. Originals are fetched on demand (editor, export) or by the jpeg/raw modes.
- **Originals before editing.** `ensureOriginal` tries local, Immich, then the camera, with typed errors mapped to German reasons and a retry in the editor. RAW edits therefore always run on a file on the iPhone.
- **Auto-pull triggers.** App becomes active (`open`) and the camera's BLE link comes up while the app is active (`open+ble`). No true background execution in v1: iOS only runs a suspended or terminated app briefly after a BLE state-restoration wake (seconds, not enough for tens of megabytes), joining the camera hotspot (`NEHotspotConfiguration`) needs the app in the foreground, and the camera Wi-Fi has no internet so Immich cannot take over anyway. `open` stays on the home network (PC Remote) because joining the camera's hotspot prompts the user; `ble` may join it because the user just switched the camera on with the app open.
- **Efficiency and resumability.** One thumbnail per new shot first, then originals newest first; per-file skip of everything that has a row or an original; a watermark so photos deleted in Umbra do not return; cancel from the library pill; one pass at a time with cooldowns; no pass while the card browser holds the camera.
- **GPS.** Location only runs while the BLE link is up; Best accuracy until the first good fix (and when the fix is older than 60 s), then 10 m accuracy with a 10 m distance filter so the GPS chip idles when the phone does not move; DD11 on 10 m movement or every 30 s as keepalive. `bleWatch` keeps a free connection request open so the link (and with it GPS and the BLE trigger) comes up when the camera is switched on.

## Consequences
- Camera-only rows exist: every consumer of `local_uri` must tolerate NULL (the upload queue, culling analysis and offload already do; export and the editor go through `ensureOriginal`).
- A shot that already has a thumbnail row is "known" to the card browser and the import tab, so it cannot be imported there (the unique source key would collide). Its original comes through editing, export or the jpeg/raw modes.
- A preview row has no Immich id; if the same file is later synced from Immich it stays "Nur Kamera" until its original is pulled and uploaded.
- `settings.camera.autoPull.skipLowPower` is stored but not enforced: React Native has no Low Power Mode API and `expo-battery` is not installed (adding it needs a native rebuild).
- Follow-up: BLE-wake background pull for the first few files if iOS time allows; enforce `skipLowPower` with `expo-battery`.
