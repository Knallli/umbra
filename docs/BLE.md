# Bluetooth LE: a6700 spec

Status: implementation spec for `modules/camera-link` (BLE side). Facts are reimplemented from public reverse engineering; no third-party code is included. **[V]** = reported working on an a6700, **[O]** = seen on other Sony models, **[A]** = assumption, verify on hardware.

Sources:
- **[agps]** Saschl/Alpha-GPS (GPL-3.0; facts only, no code): https://github.com/Saschl/Alpha-GPS (`SonyBluetoothConstants.kt`, `BleSessionCoordinator.kt`, `LocationPacketBuilder.kt`, `SonyWifiBootstrap.kt`, `docs/wifi-architecture.md`)
- **[a7m3]** whc2001/ILCE7M3ExternalGps `PROTOCOL_EN.md`: https://github.com/whc2001/ILCE7M3ExternalGps/blob/main/PROTOCOL_EN.md
- **[gl]** Greg Leeds, reverse engineering Sony BLE: https://gregleeds.com/reverse-engineering-sony-camera-bluetooth/
- **[sony]** a6700 help guide: https://helpguide.sony.net/ilc/2320/v1/en/contents/

UUIDs: services are 128-bit `8000xx00-xx00-FFFF-FFFF-FFFFFFFFFFFF`; characteristics are 16-bit (`0000xxxx-0000-1000-8000-00805F9B34FB`). Multi-byte values in BLE payloads are **big-endian**.

## 1. Camera setup [sony, V]
- MENU → Network → Cnct./PC Remote → Smartphone Connection; Bluetooth Function On; the camera waits for an app and asks for OK on first pairing.
- Location Info. Link On (geotags). Airplane Mode Off.
- Limits: 15 paired devices, 2 simultaneous connections, location links to one phone.
- Repair: delete the pairing on the camera (Manage Paired Device) and in iOS Bluetooth settings, then pair again.

## 2. Discovery and pairing
- Scan for manufacturer data with company id `0x012D` (bytes `2D 01`), device type `03 00` (camera) [a7m3, O; agps scan filter V]. Name from the peripheral (`ILCE-6700`) [A].
- Advertising status groups `[type][bitmap][unused]` after offset 8 (type `0x22`: bit 6 = pairing open) [a7m3, O]; advisory only.
- Bonding is required. iOS has no pair API: subscribe to a protected notify characteristic (DD01, else FF02); iOS shows the system pairing dialog. ATT error 5 or 15 = not yet paired, retry after the dialog [agps, V].
- Remember the peripheral identifier; reconnect with `CBConnectPeripheralOptionEnableAutoReconnect` (iOS 17+) and state restoration (`CBCentralManagerOptionRestoreIdentifierKey`).

## 3. Wi-Fi bring-up (service CC00) [agps, V]

| Char | Op | Payload |
|---|---|---|
| CC09 | notify + read | TLV records `[len u8][type u16][data…]`; type `0x0001`: data[0] Wi-Fi state (0 off, 1 starting, 2 on, 3 stopping), data[1] error (state 0 + error 2–5 = start failed) |
| CC08 | write | `01` = start Wi-Fi |
| CC06 | read | SSID: skip 3 bytes, then ASCII (1–32) |
| CC07 | read | password: skip 3 bytes, then ASCII (8–63) |
| CC0C | read, optional | BSSID, ASCII |
| CC13 | write | time sync (§4) |

Sequence: subscribe + read CC09 → write `01` to CC08 → poll CC09 every 500 ms until state 2 → read CC06, CC07 until they parse → overall timeout 45 s. Then join with `NEHotspotConfiguration(ssid:passphrase:isWEP:false)` (Hotspot Configuration entitlement), confirm the SSID, and talk PTP/IP to the gateway (docs/PTPIP.md §1, smartphone mode).

Not possible over BLE (no source): enabling PC Remote, making the camera join an infrastructure network, reading Access Authen. credentials, waking a powered-off camera [A].

## 4. Location (service DD00) [agps V, a7m3 O]

| Char | Op | Use |
|---|---|---|
| DD01 | notify | status; `03 01 02 00` = disabled on camera; `03 01 03 01` or `03 01 02 01` = enabled; advisory |
| DD21 | read | config; `byte[4] & 0x02` → camera wants the time-zone variant |
| DD30 | write | `01` before location data, `00` before disconnect |
| DD31 | write | `01` after DD30, `00` before disconnect |
| DD11 | write with response | location packet |

Handshake: subscribe DD01 → read DD21 → DD30 `01` → DD31 `01` → CC13 time sync → DD11 every 5 s (and on significant location change). Skip any step whose characteristic is missing.

DD11 packet:

| Offset | Len | Value |
|---|---|---|
| 0 | 2 | length of the rest: `00 5D` (93) with TZ, `00 59` (89) without |
| 2 | 3 | `08 02 FC` |
| 5 | 1 | `03` with TZ, `00` without |
| 6 | 5 | `00 00 10 10 10` |
| 11 | 4 | latitude × 1e7, int32 |
| 15 | 4 | longitude × 1e7, int32 |
| 19 | 2 | UTC year |
| 21 | 5 | UTC month, day, hour, minute, second |
| 26 | 65 | zeros |
| 91 | 2 | standard UTC offset in minutes, int16 (TZ variant only) |
| 93 | 2 | DST offset in minutes (TZ variant only) |

Total 95 bytes (TZ) or 91. Check `maximumWriteValueLength(for: .withResponse)` ≥ 95 [A].

CC13 time sync (13 bytes): `0C 00 00`, local year u16, month, day, hour, minute, second, DST flag (0/1), signed hours of the standard offset, absolute minutes of the standard offset.

Location filtering: best accuracy, ignore fixes more than 200 m worse than the current one; no location is recorded while BLE is disconnected.

## 5. Remote shutter (service FF00, later) [gl O, agps]
FF01 writes: half press `01 07`/`01 06`, full press `01 09`/`01 08`; photo = `0107, 0109, 0108, 0106`. FF02 notifies `02 A0 00` ready, `02 3F 20` focus acquired.

## 6. iOS
- Info.plist: `NSBluetoothAlwaysUsageDescription`, `NSLocationWhenInUseUsageDescription`, `NSLocationAlwaysAndWhenInUseUsageDescription` (German), `UIBackgroundModes` = `bluetooth-central`, `location`.
- Entitlements: `com.apple.developer.networking.HotspotConfiguration`, `com.apple.developer.networking.wifi-info` (SSID check).
- Location runs natively (`CLLocationManager`, `allowsBackgroundLocationUpdates`, `pausesLocationUpdatesAutomatically = false`); ask When In Use first, then Always. GPS push must not depend on JS running.
- Location updates only run while the BLE link is up (started in the BLE ready callback, stopped on disconnect). Accuracy and send cadence: CONTRACTS §7, ADR 0012.
- Open question (test on hardware): does a BLE location link count as "connected to a smartphone" and block PC Remote [sony]?
