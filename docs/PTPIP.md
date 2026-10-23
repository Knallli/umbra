# PTP/IP over Wi-Fi: a6700 wire spec

Status: implementation spec for the Wi-Fi import (`modules/camera-link`, `src/features/camera`). Behaviour marked **[V]** was verified on an ILCE-6700 with firmware 2.00 by alpha2go; **[A]** is an assumption. We reimplement from this document; no third-party code is included.

Sources:
- **[a2g]** alpha2go (Apache-2.0), `docs/protocol.md`, `docs/a6700.md`, `ptpip/*`: https://github.com/Knallli/alpha2go
- **[gp]** libgphoto2 `camlibs/ptp2/ptpip.c`, `ptp.h`: https://github.com/gphoto/libgphoto2
- **[sony]** a6700 help guide, PC Remote: https://helpguide.sony.net/ilc/2320/v1/en/contents/0903_pc_remote_function.html

All integers are little-endian.

## 0. Camera setup

- MENU → Network → Cnct./PC Remote → **PC Remote Function → PC Remote: On** [sony].
- Connection: camera joins the home Wi-Fi, or the camera's own access point (phone joins the camera's SSID in iOS Settings; AP-mode IP **[A]**, found by the scan).
- **Access Authen.: On** (recommended). User, password and fingerprint are shown at MENU → Network → Network Option → Access Authen. Info. The fingerprint changes when the camera's network settings are reset.
- No smartphone (Creators' App) may be connected at the same time [sony].
- A longer Power Save Start Time keeps the camera on the network.

## 1. Transport

### Access Authen. On: SSH [V]

| Item | Value |
|---|---|
| Ports | Only TCP **22** is open (banner `SSH-2.0-OpenSSH_7.9`); 15740 is closed. |
| Host key | ECDSA. Fingerprint = `SHA256:` + **unpadded** standard base64 of SHA-256 over the host key blob (SSH wire format), as `ssh-keygen -lf` prints. |
| Fingerprint check | Normalize both sides (strip whitespace, `SHA256:` prefix, trailing `=`), compare exactly, **before** sending any credential. Mandatory. |
| Auth | **keyboard-interactive only**; answer every prompt with the password. (`password` method fails harmlessly.) |
| KEX / ciphers | Defaults of a current SSH client work against OpenSSH 7.9. |
| Handshake timeout | 10 s. |
| Channels | One SSH session, **two `direct-tcpip` channels**: command, then event. Target host the literal string **`"localhost"`**, port 15740 (`127.0.0.1` is "administratively prohibited"). |
| Keepalive | none needed. |

### Smartphone mode: camera AP started over BLE [agps]
docs/BLE.md §3 starts the camera's smartphone AP and returns SSID + password. iOS joins with `NEHotspotConfiguration` (`joinOnce = false`; joinOnce drops after ~15 s in background; `alreadyAssociated` = success), then waits until `NEHotspotNetwork.fetchCurrent` reports the SSID and the Wi-Fi path has one IPv4 gateway. The camera is that gateway. Plain TCP 15740, two connections, **sockets bound to the Wi-Fi interface** (the AP has no internet; iOS would otherwise route via cellular). Random GUID per connection, any friendly name (≤ 40 UCS-2 chars incl. NUL); no pairing prompt. Session differs, see §3.

### Access Authen. Off: plain PTP/IP [A]
TCP 15740, two connections (command, event). The camera asks for pairing on first connect; refusal is InitFail. Persist one GUID per install. Untested.

## 2. PTP/IP framing [V]

Header: `u32 length` (incl. the 8-byte header), `u32 type`. Reject packets over 64 MiB.

| Type | Name | Payload |
|---|---|---|
| 1 | InitCommandRequest | `GUID[16]`, friendly name UCS-2LE + NUL u16, `u32 version = 0x00010000` |
| 2 | InitCommandAck | `u32 connNumber`, `GUID[16]`, camera name UCS-2LE + NUL (`ILCE-6700`); ignore trailing bytes; ≥ 20 bytes |
| 3 | InitEventRequest | `u32 connNumber`, sent on the event connection |
| 4 | InitEventAck | empty |
| 5 | InitFail | `u32 reason` |
| 6 | OperationRequest | `u32 dataPhase` (1 none/receive, 2 host sends), `u16 opcode`, `u32 tid`, 0–5 × `u32` params |
| 7 | OperationResponse | `u16 code`, `u32 tid`, `u32` params while ≥ 4 bytes remain |
| 8 | Event | `u16 code`, `u32 tid`, `u32` params |
| 9 | StartData | `u32 tid`, `u64 totalLength` (may be all ones) |
| 10 | Data | `u32 tid`, bytes |
| 11 | Cancel | treat as error 0x201F |
| 12 | EndData | `u32 tid`, bytes (may hold the last chunk) |
| 13 / 14 | Probe request / response | answer 13 with an empty 14 on the same connection |

- Order: command connection → InitCommand → event connection → InitEvent.
- Transaction ids: OpenSession uses tid 0; later ops use 1, 2, …. One transaction at a time.
- Receive: ignore StartData, append Data/EndData payloads after their tid, stop at OperationResponse (it may arrive without a data phase on error).
- Send data: StartData(tid, len), then EndData(tid + bytes).
- Timeout 30 s per reply; any timeout or I/O error closes the connection (no reliable cancel; cancel = close and reconnect).

Response codes used: 0x2001 OK, 0x2005 OperationNotSupported, 0x2013 StoreNotAvailable, 0x2019 DeviceBusy, 0x201D InvalidParameter, 0x201E SessionAlreadyOpen.

## 3. Session [V]

| Step | Op | Params | Notes |
|---|---|---|---|
| 1 | GetDeviceInfo 0x1001 | — | before the session. Dataset: u16 stdVersion, u32 vendorExtId (0x11), u16 vendorExtVersion, PTP string, u16 functionalMode, 5 × (u32 n + n × u16) arrays (ops, events, props, capture formats, image formats), 4 PTP strings (manufacturer, model, deviceVersion, serial). PTP string = `u8 count incl. NUL` + UCS-2LE. |
| 2 | OpenSession 0x1002 | 1 | 0x201E counts as OK. |
| 3 | SDIO_Connect 0x9201 | 1, 0, 0 | |
| 4 | 0x9201 | 2, 0, 0 | |
| 5 | SDIO_GetExtDeviceInfo 0x9202 | 0x12C, 1 | reply `u16 protocolVersion`, `u32 n + n × u16` props, `u32 m + m × u16` controls; retry ≤ 20 × 100 ms while both lists are empty. a6700: 0x12C, 371 props, 57 controls. |
| 6 | 0x9201 | 3, 0, 0 | |

Smartphone mode (camera AP via BLE) [agps, sequence observed on a6700]: GetDeviceInfo (must list 0x9201, 0x9202) → **SDIO_OpenSession 0x9210 (1, 2)** (session 1, combined shooting + transfer; a6700 reports DID 4.00) instead of 0x1002 → 0x9201 (1,0,0) → (2,0,0) → SDIO_GetVendorCodeVersion **0x9216** (response param[0], a6700: 310) → 0x9202 (0x12C, 1) → 0x9201 (3,0,0). Then, if the ext-info controls contain **0xD30F**, enter content transfer: **0x9207 SDIO_ControlDevice (0xD30F, 1)** with data out `02 00`, wait up to 3 s for a 0xC203-style result event (proceed after the wait either way [A]); leave it with data `01 00`. Any non-OK step: CloseSession and fail. Shutdown: leave transfer, then 0x9207 (0xD308, 1) with `02 00` then `01 00` ("end direct connection", camera turns its Wi-Fi off), then CloseSession; remove the hotspot configuration.

If the camera lacks 0x923C/0x923D (or 0xD30F) in smartphone mode, Alpha-GPS falls back to standard PTP (0x9212, GetObjectHandles, GetPartialLargeObject 0x9211). **Not built**; Umbra reports "nicht unterstützt" and points to PC Remote.

- PC Remote: stay in remote mode; 0x923B–0x923E work there and the camera UI stays usable. **Never send 0x9212** (contents transfer mode locks the UI).
- Content transfer is supported if the vendor is Sony and the op list contains 0x923B, 0x923C and 0x923D.
- Disconnect: CloseSession 0x1003, close both channels, close SSH.

## 4. Contents [V]

The a6700 card is **slot 1** (slot 2 → 0x201D).

| Op | Params | Reply data |
|---|---|---|
| 0x923B GetCapturedDateList | slot | `u32 n`, `n × u64` capture dates |
| 0x923C GetContentsInfoList | cursorLo, cursorHi, **100**, slot, **0** | content page (below) |
| 0x923D GetContentsData | contentId, `slot << 24 \| fileId`, offsetLo, offsetHi, `size \| (last ? 1 << 31 : 0)` | raw file bytes; response params are not a length |
| 0x923E GetContentsCompressedData | contentId, `slot << 24 \| fileId`, type (1 thumbnail, 2 screennail) | image bytes |

**Hard rules** (violations hang or crash the camera):
1. Always 0x923B first. If n = 0, **never send 0x923C** (it never answers on an empty slot and the session dies). 0x201D / 0x2013 on 0x923B = no card.
2. Send 0x923C with exactly `(lo, hi, 100, slot, 0)`. Guessed parameters crashed the a6700 until a power cycle.

Paging: first cursor 0; next cursor = createdUtc of the last entry; a page with fewer than 100 entries is the last. Dedupe by contentId. A cursor that does not advance is an error.

0x923C page layout:

| Field | Type | Meaning |
|---|---|---|
| header | 0x90 bytes | skip (starts with `u32 100`, u64 timestamp) |
| at 0x90 | u32 | content count |
| per content | 7 × u32 | type (1 still, 4 movie), contentId, dirNumber (100 = 100MSDCF), fileNumber, groupType, groupId, representative |
| | 4 × u64 | createdUtc, modifiedUtc (real UTC ms), createdLocal, modifiedLocal (wall clock encoded as UTC) |
| | i32, u32, u32 | rating, protected, dummy |
| | u32 + bytes | shot-mark length, bytes |
| | u32 | file count |
| per file | u16 fileId + 2 pad | |
| | u32 + bytes | path length incl. NUL, ASCII path, e.g. `A:/DCIM/100MSDCF/DSC00001.JPG` |
| | u32 | format: 0x3801 JPEG, 0xB101 ARW, 0xB110 HEIF, 0xB982 MP4, 0xBA82 XML |
| | u64 | size |
| | 32 bytes | UMID |
| | u32 flag (+ u32 w, u32 h) | image params if flag ≠ 0 |
| | u32 flag (+ 0x4C bytes) | video params if flag ≠ 0 |
| | u32 flag (+ 0x10 bytes) | audio params if flag ≠ 0 |

A RAW+JPEG (or RAW+HEIF) shot is **one content with two files**.

Download: 4 MiB chunks (Alpha-GPS uses 512 KiB in smartphone mode; use 512 KiB there [A]), never past the end, bit 31 on the chunk where offset + size ≥ file size. Bytes received = data-phase length; fail on 0 bytes or more than requested. Resume = request again at any offset. Measured 10–14 MB/s over SSH.

Thumbnails: ARW → 160×120 JPEG, HEIF → 320×212 HEIF; JPEG files **[A]** JPEG.

Busy: 0x2005 / 0x2019 on any of these ops = card access unavailable right now (menu or playback open, card being written). The session stays usable; do not retry in a loop, tell the user.

Events: 0xC240 (slot, contentId, 1) = contents changed (seen after a delete). New shots are **not** announced reliably [A]; the browser refreshes on demand.

## 5. Discovery

Unicast TCP probe of the phone's Wi-Fi /24 on ports 22 and 15740 (400 ms connect timeout, 64 in parallel), then confirm with the SSH fingerprint or PTP/IP init. No SSDP: multicast on iOS needs an Apple-approved entitlement. The last known IP is tried first. Manual IP entry as fallback.

## 6. iOS constraints

- `NSLocalNetworkUsageDescription` (German) in Info.plist; the prompt appears on the first probe.
- Foreground only: iOS suspends the app and the sockets die. Keep the screen awake during transfer; reconnect and resume by offset after an error.
- Camera AP mode has no internet; the Immich queue waits until the phone is back on a normal network.

## 7. Later (remote control, not built)

Live view: GetObject on handle 0xFFFFC002 (or port 60152 through the tunnel [a2g]); capture via SetControlDeviceB 0x9207 on ShutterHalfRelease 0xD2C1 / ShutterRelease 0xD2C2; properties via 0x9209 and event 0xC203 [gp]. BLE GPS push is not covered.
