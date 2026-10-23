# camera-link

Local Expo native module (iOS only): Sony a6700 transport over Wi-Fi. API and errors: `docs/CONTRACTS.md` §7, wire format: `docs/PTPIP.md`, SSH choice: `docs/adr/0006-ssh-with-libssh2.md`.
The module is a thin transport; PTP op order and parsing live in `src/features/camera`.

## Layout

- `ios/Net.swift`: deadlines, cancel flag, non-blocking TCP connect, `/24` scan
- `ios/ByteStream.swift`: `ByteStream` (plain socket or SSH `direct-tcpip` channel) and the libssh2 session wrapper
- `ios/PtpIpClient.swift`: PTP/IP framing, init handshake, serialized transactions, event pump
- `ios/CameraLinkModule.swift`: Expo module definition, connect/download flow
- `ios/Vendor/libssh2.xcframework`: checked in, built by `scripts/build-libssh2.sh`

## Concurrency

libssh2 sessions are not thread-safe, so all socket and libssh2 work runs on one serial queue. Sessions are non-blocking and every wait is a `poll()` slice (max 50 ms) against a deadline, which lets the command and event channels be read in turn and lets `disconnect()` abort a running download via the cancel flag. While idle, a 250 ms timer on the same queue drains the event channel and answers probes.

## Rebuilding libssh2

```bash
brew install cmake
modules/camera-link/scripts/build-libssh2.sh
```

Pinned: libssh2 1.11.1 (SHA-256 `d9ec76cb...`), mbedTLS 3.6.7 LTS (SHA-256 `a7e8bcbe...`); full checksums are in the script. iOS 18.0, arm64 device and simulator, no zlib. Bump the versions and checksums in the script on security releases, then commit the new xcframework.

## Notes

- Hosts are IPv4 literals (no DNS).
- A fatal error (timeout, I/O) closes the link and emits `onDisconnect`; `disconnect()` itself does not.
- The SSH password is only held in memory during authentication and never logged.

## BLE, camera Wi-Fi and GPS (iOS)

- `Ble.swift`: one `CBCentralManager` (restore id `umbra.camera`), scan, pairing gate, Wi-Fi bring-up (docs/BLE.md §2-3).
- `Hotspot.swift`: `NEHotspotConfiguration` join, SSID + single IPv4 gateway check.
- `Gps.swift`: native location push over DD11; state in UserDefaults (`umbra.gps.*`), resumed from `CameraLinkAppDelegate` on launch without JS.
- Plain/SSH sockets are bound to `en0` (`IP_BOUND_IF`).
- Needs the Hotspot Configuration and wifi-info entitlements (app.json) and a real device.
