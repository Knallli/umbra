# PTP/IP over Wi-Fi: spec draft (phase 2)

Status: draft. Nothing here has been tested against an a6700 yet. Items marked **[unverified]** come from memory, third-party reports or inference and must be checked on hardware. Items cited with a source were read directly in that source.

Sources:
- **[gp-ptpip]** libgphoto2 `camlibs/ptp2/ptpip.c`: https://github.com/gphoto/libgphoto2/blob/master/camlibs/ptp2/ptpip.c
- **[gp-ptph]** libgphoto2 `camlibs/ptp2/ptp.h`: https://github.com/gphoto/libgphoto2/blob/master/camlibs/ptp2/ptp.h
- **[gp-ptpc]** libgphoto2 `camlibs/ptp2/ptp.c`: https://github.com/gphoto/libgphoto2/blob/master/camlibs/ptp2/ptp.c
- **[gp-lib]** libgphoto2 `camlibs/ptp2/library.c`: https://github.com/gphoto/libgphoto2/blob/master/camlibs/ptp2/library.c
- **[sony-sdk]** Sony Camera Remote SDK overview: https://support.d-imaging.sony.co.jp/app/sdk/en/index.html

## 1. PTP/IP basics

All integers are little-endian. Two TCP connections to the camera, both on port 15740 by default [gp-ptpip: `port = 15740`, `eventport = port`]: a command/data connection and an event connection. Every packet starts with a header: `length u32` (whole packet incl. header), `type u32` [gp-ptpip: `ptpip_len 0`, `ptpip_type 4`].

Packet types [gp-ptph `PTPIP_*`]:

| Type | Name |
|------|------|
| 1 | Init Command Request |
| 2 | Init Command Ack |
| 3 | Init Event Request |
| 4 | Init Event Ack |
| 5 | Init Fail |
| 6 | Operation Request (cmd request) |
| 7 | Operation Response |
| 8 | Event |
| 9 | Start Data Packet |
| 10 | Data Packet |
| 11 | Cancel Transaction |
| 12 | End Data Packet |
| 13 | Ping |
| 14 | Pong |

### Handshake

1. Open the command socket. Send **Init Command Request**:

   | Offset | Size | Field |
   |--------|------|-------|
   | 0 | 4 | length |
   | 4 | 4 | type = 1 |
   | 8 | 16 | initiator GUID |
   | 24 | 2n | friendly name, UCS-2 LE, NUL terminated |
   | 24+2n | 2 | protocol version minor (0x0000) |
   | 26+2n | 2 | protocol version major (0x0001) |

   Layout from [gp-ptpip `ptp_ptpip_init_command_request`]. libgphoto2 writes minor then major.
2. Camera replies **Init Command Ack** (type 2): `connection number u32` (offset 8; libgphoto2 stores it as `eventpipeid`), `responder GUID 16 bytes`, `camera name UCS-2` [gp-ptpip `ptpip_cmdack_*`]. Or **Init Fail** (type 5); libgphoto2 treats that as access denied (likely a rejected pairing) [gp-ptpip].
3. Open the event socket. Send **Init Event Request**: header (length 12, type 3) + `connection number u32` [gp-ptpip `ptp_ptpip_init_event_request`]. Camera answers **Init Event Ack** (type 4, header only).
4. The GUID identifies the initiator; cameras that require pairing remember it. Sony cameras presumably accept any stable random GUID **[unverified]**. Generate once and persist it in the Keychain.

### Transactions

Operation Request (type 6) [gp-ptpip `ptp_ptpip_sendreq`]:

| Offset | Size | Field |
|--------|------|-------|
| 0 | 4 | length = 18 + 4 * nparams |
| 4 | 4 | type = 6 |
| 8 | 4 | data phase: 1 = no data or data from camera, 2 = data to camera |
| 12 | 2 | operation code |
| 14 | 4 | transaction id |
| 18 | 4 each | up to 5 parameters |

Data phase from camera: **Start Data** (type 9: `transaction id u32`, `total length u64`) [gp-ptpip: request size 0x14 for send direction: 8 header + 4 transid + 8 length], then zero or more **Data** packets (type 10: `transaction id u32` + payload) and a final **End Data** (type 12: same layout). Data to camera uses the same packets in the opposite direction. Then the camera sends **Operation Response** (type 7): `response code u16`, `transaction id u32`, up to 5 params u32 [gp-ptpip `ptpip_resp_*`]. A response may arrive without a data phase on error [gp-ptpip, comment "might happen if we have no data transfer due to error"].

Events (event socket, type 8): `event code u16`, `transaction id u32`, up to 3 params [gp-ptpip `ptpip_event_*`]. Ping/Pong (13/14) should be answered; libgphoto2 does not handle them yet [gp-ptpip TODO].

Session: standard PTP OpenSession (0x1002) with a session id before normal operations **[unverified for Sony PTP/IP; see section 2 for Sony's own open session 0x9210]**.

## 2. Sony vendor extension

Sony cameras hide their remote operations behind vendor opcodes. libgphoto2 flow on connect [gp-lib, search `ptp_sony_sdioconnect`]:

1. GetDeviceInfo (0x1001). If the manufacturer is "Sony Corporation" in PTP/IP mode the vendor extension is forced to Sony [gp-lib].
2. If `SDIO_GetExtDeviceInfo (0x9202)` is listed as supported:
   1. `SDIO_Connect (0x9201)` params `(1, 0, 0)`; data-in, 8 bytes, all zero [gp-lib; gp-ptph comment].
   2. `SDIO_Connect` params `(2, 0, 0)`.
   3. `SDIO_GetExtDeviceInfo (0x9202)` with param `0x12c` (protocol 3.00; older `0x0c8` = 2.00). Retried up to 20 times until the data is non-empty. The reply starts with a `u16` version, then arrays of extra opcodes/events/props; the top bits of each code classify it: `0x1xxx` operation, `0x4xxx` event, `0x5xxx` property [gp-ptpc `ptp_sony_get_vendorpropcodes`, gp-lib]. If the camera answers with empty data it is protocol 2 [gp-ptpc].
   4. `SDIO_Connect` params `(3, 0, 0)`.
3. Then set `PriorityMode (0xD25A)` to 1 ("application") via SetControlDeviceA [gp-lib].

Opcodes [gp-ptph]:

| Code | Name |
|------|------|
| 0x9201 | SDIO_Connect |
| 0x9202 | SDIO_GetExtDeviceInfo |
| 0x9205 | SDIO_SetExtDevicePropValue ("SetControlDeviceA"), 1 param = prop code, data to camera = value |
| 0x9207 | SDIO_ControlDevice ("SetControlDeviceB"), 1 param = prop code, data to camera = value |
| 0x9209 | SDIO_GetAllExtDevicePropInfo (blob of all property descriptors; 8-byte header then descriptors) |
| 0x9210 | SDIO_OpenSession |
| 0x9211 | SDIO_GetPartialLargeObject |
| 0x9212 | SDIO_SetContentsTransferMode |
| 0x9215 | SDIO_GetDisplayStringList |
| 0x9223 | SDIO_GetLensInformation |
| 0x922F | SDIO_OperationsResultsSupported |
| 0x96F2-0x96FE | "QX" variants (QX/lens-style cameras, not needed for a6700) |

Events [gp-ptph]: 0xC201 ObjectAdded, 0xC202 ObjectRemoved, 0xC203 DevicePropChanged (param1 = prop), 0xC206 CapturedEvent, 0xC20D ContentsTransferEvent.

Properties of interest [gp-ptph]: 0xD2C1 ShutterHalfRelease, 0xD2C2 ShutterRelease (full press), 0xD213 FocusFound, 0xD215 ObjectInMemory, 0xD221 LiveViewStatus, 0xD21D MovieRecordingState, 0xD25A PriorityMode, 0xD20D ShutterSpeed, 0xD21E ISO, 0xD224 ExposureCompensation, 0xD20E/0xD218 battery. a6700 specific values and which ones it exposes **[unverified]**.

Polling: after changes the camera state is read with GetAllExtDevicePropInfo (0x9209); libgphoto2 calls it repeatedly "to avoid caching" and also watches events 0xC203 [gp-lib].

### Live view
Fetch the JPEG with `GetObjectInfo` then `GetObject (0x1009)` on the fixed handle `0xFFFFC002`. Retry while `InvalidObjectHandle` (live view not up yet, up to about 1 s on some models) or `AccessDenied` (too fast), with 20-50 ms sleeps. The payload starts with a small header; libgphoto2 reads a leading `u32` offset to the JPEG and checks for the `FF D8` marker [gp-lib, case `PTP_VENDOR_SONY` in the preview function]. Whether the live-view stream must be started explicitly (LiveViewStatus 0xD221) for the a6700 **[unverified]**.

### Capture
Sequence in libgphoto2 [gp-lib, Sony capture function]:
1. Optional wait of about 3 s after connect for certain models (ZV-1, RX100M7, A7R4); needed for the a6700 **[unverified]**.
2. Drain stale image: if `ObjectInMemory (0xD215)` >= 0x8000, read object `0xFFFFC001` and discard.
3. SetControlDeviceB `ShutterHalfRelease (0xD2C1)` = `0x0002` (u16) = press.
4. SetControlDeviceB `ShutterRelease (0xD2C2)` = `0x0002`.
5. Hold until event `DevicePropChanged(0xD213 FocusFound)` or `ObjectAdded`, at most 1 s; skip waiting in manual focus.
6. Release in reverse: `ShutterRelease` = `0x0001`, then `ShutterHalfRelease` = `0x0001`.
7. Wait for `ObjectInMemory` / `ObjectAdded` (handle `0xFFFFC001` for the in-RAM image), then `GetObject`.

## 3. Camera-side setup (a6700)

**[unverified]** All of this must be checked on the camera; Sony menu names vary by firmware.
- The camera must support remote control via Wi-Fi. Sony lists ILCE-6700 as supported by its Camera Remote SDK over USB and Wi-Fi [sony-sdk]; this does not by itself prove the mode our client will speak is identical, but the SDK speaks the same PTP-based protocol (assumption).
- Expected menu: Network > "PC Remote Function" (On), "PC Remote Cnct Method" (Wi-Fi/Ethernet over IP), "Access Authen. Settings" (on/off, with user/password on newer firmwares), pairing via "Pairing" and a confirmation on the camera. Whether the a6700 offers authentication, and whether PTP/IP clients must register their GUID or credentials, must be verified.
- Camera connects either as an access point (camera AP: phone joins the camera's SSID) or as a client of an existing network (phone and camera on the same LAN or phone hotspot).
- Discovery: camera likely advertises via SSDP/UPnP (`urn:schemas-sony-com:service:ScalarWebAPI` is used for older Sony cameras; PTP/IP discovery may use a different description) **[unverified]**. Fallback: manual IP entry, or fixed IP 192.168.122.1 in camera AP mode (used by older Sony APs; **[unverified]** for a6700).

## 4. Content transfer options

| Option | How | Notes |
|--------|-----|-------|
| Standard PTP | `GetStorageIDs`, `GetObjectHandles`, `GetObjectInfo`, `GetObject` / `GetPartialObject` | Works for browse and download; Sony may limit it in remote mode **[unverified]** |
| Sony remote transfer | `SDIO_SetContentsTransferMode (0x9212)`, `GetPartialLargeObject (0x9211)`, events 0xC20D/0xC20F | Gives access to full-size files and lists; parameters undocumented in libgphoto2 **[unverified]**, Sony's PTP Command docs describe the official flow |
| In-RAM capture | `ObjectInMemory` + handle `0xFFFFC001` | For remote shutter; image delivered right after capture |

Plan: implement standard PTP first; use remote transfer mode only if file access is blocked or too slow.

## 5. iOS constraints

- Local network permission: add `NSLocalNetworkUsageDescription` (German text) to Info.plist; for Bonjour browsing also `NSBonjourServices`. Plain TCP to a known IP triggers the prompt on first use. SSDP uses UDP multicast (239.255.255.250:1900), which on iOS additionally requires the `com.apple.developer.networking.multicast` entitlement approved by Apple **[unverified: confirm requirement and approval path before relying on SSDP]**; manual IP is the fallback.
- Use `Network.framework` `NWConnection` (TCP) for both sockets; reconnect on path change.
- No background sockets: iOS suspends the app, TCP connections die. Remote control and transfer are foreground only. Background auto-import (M3) must use something else (e.g. USB, or push-triggered short sessions) **[unverified]**.
- Camera AP: the phone must join the camera's Wi-Fi, which has no internet; `NEHotspotConfiguration` can join programmatically (needs entitlement, prompts user) **[unverified]**. Immich upload then waits until the phone is back on normal Wi-Fi.
- Hotspot / shared LAN: the camera joins the iPhone hotspot or home Wi-Fi; the phone keeps internet. Preferred.
- Expo has no module for this; implement a Swift module (`modules/ptpip`) separate from `image-engine` (ADR 0001).

## 6. Open questions to verify on hardware

1. Does the a6700 PTP/IP accept any GUID, or does it require pairing/confirmation; what does Init Fail look like?
2. Exact menu names and options for PC Remote, authentication and connection method on the current a6700 firmware.
3. Is a standard `OpenSession` required, or `SDIO_OpenSession (0x9210)`?
4. Is protocol 3.00 negotiated; what is in the 0x9202 reply for the a6700?
5. Is the 3 s start-up wait needed before capture?
6. Which of the props 0xD2C1/0xD2C2 and 0xD25A are used by the a6700 and with which values (RAW+JPEG capture, drive mode)?
7. Live view: frame size, fps over Wi-Fi, whether `LiveViewStatus` must be enabled.
8. Can files on the card be listed and downloaded in remote mode, or only via `SetContentsTransferMode`?
9. Discovery: SSDP service type, or fixed IP in camera AP mode; is the multicast entitlement needed or does Bonjour suffice?
10. Behavior when iOS suspends the app: how fast does the camera release the session; is re-init clean?
11. BLE pairing and the GPS-to-camera protocol (Sony Creators' App uses BLE; not covered here).
12. Does the Sony SDK license forbid reimplementing against its docs (we use only libgphoto2 and wire behavior; check Sony's PTP Command docs terms before using them).
