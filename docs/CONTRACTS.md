# Contracts

Shared interfaces between the layers. Change them here first, then in code.

## 1. Edit recipe (`src/features/editor/recipe.ts`)

Non-destructive. Stored as JSON per photo (`photos.recipe`) and per preset. All sliders are neutral at `0`.

```ts
export type HslBand = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';
export type CurvePoint = [x: number, y: number]; // both 0..1, sorted by x, always includes [0,0] and [1,1]
export type Aspect = 'free' | 'original' | '1:1' | '4:5' | '3:2' | '16:9';

export type Recipe = {
  version: 1;
  exposure: number;    // EV, -3..3
  contrast: number;    // -100..100
  highlights: number;  // -100..100
  shadows: number;     // -100..100
  whites: number;      // -100..100
  blacks: number;      // -100..100
  temperature: number; // -100..100 (cool..warm)
  tint: number;        // -100..100 (green..magenta)
  vibrance: number;    // -100..100
  saturation: number;  // -100..100
  curve: CurvePoint[]; // master RGB curve, 2..8 points
  hsl: Record<HslBand, { h: number; s: number; l: number }>; // each -100..100
  crop: { x: number; y: number; w: number; h: number; angle: number; aspect: Aspect } | null;
  // x,y,w,h normalized 0..1 relative to the straightened image; angle in degrees -45..45
};
```

Exports: `NEUTRAL_RECIPE`, `isNeutral(r)`, `mergeRecipe(base, partial)`, `clampRecipe(r)`.
A preset applies everything except `crop`.

## 2. Native module `image-engine` (`modules/image-engine`)

Swift, Core Image + Vision + ImageIO. JS entry `modules/image-engine/index.ts`, imported as `@/../modules/image-engine` or via the alias `image-engine` defined in tsconfig paths.

```ts
type RenderOptions = {
  maxDimension?: number;          // long edge in px; omit = full resolution
  format: 'jpeg' | 'heif';
  quality?: number;               // 0..1, default 0.9
  destUri?: string;               // file:// target; default = new file in cache dir
};
render(srcUri: string, recipe: Recipe | null, opts: RenderOptions): Promise<string>; // returns file:// uri
autoEnhance(srcUri: string): Promise<Partial<Recipe>>; // slider values, never crop
readMetadata(srcUri: string): Promise<PhotoMetadata>;

type PhotoMetadata = {
  width: number; height: number;
  captureDate?: string;  // ISO 8601, from EXIF DateTimeOriginal (+ OffsetTimeOriginal)
  make?: string; model?: string; lens?: string;
  iso?: number; aperture?: number; shutter?: string; focalLength?: number;
  latitude?: number; longitude?: number;
};
```

- RAW (`.arw`, `.dng`) is decoded with `CIRAWFilter`, everything else with `CIImage(contentsOf:)` with orientation applied.
- Render order: decode → exposure → temperature/tint → highlights/shadows → tone (whites, blacks, contrast, user curve, as one 1D LUT) → HSL (3D color cube) → vibrance → saturation → straighten + crop → resize → encode. Metadata (EXIF, GPS) is copied into the output, orientation reset to up.
- `autoEnhance` maps `CIImage.autoAdjustmentFilters()` and simple histogram stats onto recipe fields (exposure, highlights, shadows, vibrance, temperature, tint, curve). A detected face (Vision) caps the vibrance/saturation push to protect skin tones.
- All work runs off the main thread. Errors reject with a code: `ERR_DECODE`, `ERR_ENCODE`, `ERR_IO`.

## 3. Database (`expo-sqlite`, file `umbra.db`, migrations via `PRAGMA user_version`)

```sql
sessions(id TEXT PK, created_at TEXT, source TEXT, photo_count INTEGER)
photos(
  id TEXT PK, session_id TEXT, file_name TEXT, file_size INTEGER, file_mtime INTEGER,
  kind TEXT CHECK(kind IN ('raw','jpeg','heif')), pair_id TEXT NULL,      -- sibling RAW<->JPEG id
  local_uri TEXT NULL,              -- original in Documents/originals; NULL when offloaded
  preview_uri TEXT, thumb_uri TEXT, -- 2048px / 400px JPEGs in Documents/derived
  width INTEGER, height INTEGER, capture_date TEXT, metadata TEXT,          -- JSON PhotoMetadata
  rating INTEGER DEFAULT 0, flag TEXT NULL CHECK(flag IN ('pick','reject')),
  recipe TEXT NULL, edited_at TEXT NULL, edit_uri TEXT NULL,
  photos_asset_id TEXT NULL,        -- iOS Photos asset id, if saved there
  immich_asset_id TEXT NULL, immich_edit_asset_id TEXT NULL, sha1 TEXT NULL,
  created_at TEXT
)
albums(id TEXT PK, name TEXT, created_at TEXT)
album_photos(album_id TEXT, photo_id TEXT, PRIMARY KEY(album_id, photo_id))
presets(id TEXT PK, name TEXT, recipe TEXT, created_at TEXT)
upload_queue(
  id TEXT PK, photo_id TEXT, variant TEXT CHECK(variant IN ('original','edit')),
  status TEXT CHECK(status IN ('pending','uploading','done','failed')),
  attempts INTEGER DEFAULT 0, last_error TEXT NULL, next_attempt_at TEXT, created_at TEXT
)
```

Uniqueness for de-dupe: same `(file_name, file_size)` and `file_mtime` within 36 h. FAT timestamps over USB and the camera's Wi-Fi timestamps differ by up to the camera/phone time-zone gap, so an exact mtime match would miss the same file across sources; name+size alone would swallow a new uncompressed ARW (constant size) after the file number resets.
RAW+JPEG pair: same base name (`DSC01234.ARW` + `DSC01234.JPG`) in one import → `pair_id` set on both; the grid shows the JPEG as the cover with a "RAW" badge, the editor uses the RAW.

## 4. Settings (`expo-sqlite/kv-store`, key `settings`, JSON) and secrets (`expo-secure-store`)

```ts
type Settings = {
  saveToPhotos: boolean;                          // import + saved edits also go to the iOS Photos app
  photosAlbumName: string;                        // default 'Umbra'
  exportFormat: 'jpeg' | 'heif'; exportQuality: number; // default 'jpeg', 0.9
  immich: {
    url: string;                                  // e.g. https://photos.example.com (no trailing /api)
    mode: 'off' | 'manual' | 'auto';
    wifiOnly: boolean;
    album: { kind: 'none' } | { kind: 'fixed'; name: string } | { kind: 'perSession' };
    offloadOriginals: boolean;                    // delete local originals after verified upload, beyond the quota
    localQuotaGb: number;                         // default 20; while local originals (sum of file_size) exceed it, uploaded ones are offloaded oldest first (capture date), checked after each upload and each pass; the settings field commits when it loses focus, not per keystroke
  };
  camera: {
    host: string;                                 // last known camera IP, '' = not paired
    model: string;                                // from GetDeviceInfo, e.g. 'ILCE-6700'
    auth: 'ssh' | 'plain';                        // Access Authen. On / Off
    fingerprint: string;                          // 'SHA256:<base64>' confirmed by the user, ssh only
    guid: string;                                 // 32 hex chars, generated once, plain PTP/IP pairing
    importRaw: boolean;                           // Wi-Fi import also downloads .ARW, default true
    mode: 'smartphone' | 'pcRemote';              // default 'smartphone' (BLE + camera AP); 'pcRemote' = SSH on home Wi-Fi
    bleId: string;                                // CoreBluetooth peripheral identifier, '' = not paired
    gps: boolean;                                 // push iPhone location to the camera over BLE, default false
  };
};
```
Secrets: SecureStore keys `immich.apiKey`, `camera.user`, `camera.password`.

## 5. Immich

- Auth: header `x-api-key`. Required key permissions: `user.read`, `asset.upload`, `asset.read`, `asset.download`, `album.create`, `album.read`, `albumAsset.create`.
- Upload: `POST {url}/api/assets` multipart (`assetData`, `deviceAssetId` = `umbra-<photoId>-<variant>`, `deviceId` = `umbra-ios`, `fileCreatedAt`, `fileModifiedAt`), header `x-immich-checksum: <sha1 hex>`. Response `{ id, status: 'created' | 'duplicate' }`.
- Pre-check before download (`immich.mode` not off, uploads allowed on this network): `POST /api/search/metadata` `{ model: 'ILCE-6700', withExif: true, takenAfter, takenBefore, page, size: 1000 }` over the import's time range ±36 h; an entry whose name matches `originalFileName` (case-insensitive) and whose size equals `exifInfo.fileSizeInByte` within ±36 h of its `mtime` is skipped (unknown size never matches; trashed assets and ones hidden by a delete in Umbra never match, so deleting and re-importing brings a photo back) and counted in `ImportSummary.inImmich`. Any failure or 10 s timeout imports everything. The fields are deprecated since server 3.2 (`filter`/`cursor`) but still accepted.
- Verification before any offload: `GET /api/assets/{id}` and compare its `checksum` (base64 SHA-1) with the local SHA-1. Only on a match may `local_uri` be deleted.
- Rehydrate: `GET /api/assets/{id}/original` → `Documents/originals/...`, then set `local_uri` again.
- Library sync (`src/features/immich/library.ts`, on app start and from Einstellungen): `POST /api/search/metadata` `{ model: 'ILCE-6700', withExif: true, page, size: 1000 }`. Skipped when no server URL is set or uploads are not allowed on this network; the result then carries the skip reason instead of a count. Each non-trashed image asset that is not an Umbra edit upload (`*-edit-<stamp>.<ext>`) and not yet known (by `immich_asset_id`/`immich_edit_asset_id`, by name+size+mtime ±36 h, or hidden) becomes a `photos` row with `local_uri` NULL, `immich_asset_id`, `sha1` = hex of `checksum`, metadata from `exifInfo`, `capture_date` = `localDateTime` without `Z`, in a session with source `immich`. Thumbnail: `GET /api/assets/{id}/thumbnail?size=thumbnail` into `Documents/derived` (also used as preview); the viewer replaces the preview with `size=preview` on first open. Originals come via rehydrate (editor, export). Deleting a row in Umbra hides its asset ids (original and edit) from later syncs (kv `immich.hidden`), it never deletes in Immich; a pair sibling from another session is unpaired, not deleted.
- Pairing across sources: after a sync or import, unpaired RAW and JPEG/HEIF rows with the same base name (case-insensitive) and `file_mtime` within 36 h get `pair_id` on both.
- Extra key permission for the sync: `asset.view` (thumbnails).
- Verify endpoint shapes against the server version at runtime (`GET /api/server/version`) and the docs at https://api.immich.app.

## 6. Routes (expo-router, `src/app`)

```
(tabs)/index      Bibliothek
(tabs)/import     Import
(tabs)/settings   Einstellungen
camera/browse     Card browser over Wi-Fi (thumbnails, select, import)
photo/[id]        Viewer (rating, flag, EXIF, share, export)
edit/[id]         Editor (modal, full screen)
```

## 7. Camera over Wi-Fi

Wire protocol: `docs/PTPIP.md`. Native stays a thin transport; parsing and op order live in TypeScript (`src/features/camera`) so they are unit-tested.

### Native module `camera-link` (`modules/camera-link`, alias `camera-link`)

```ts
type Transport =
  | { kind: 'ssh'; user: string; password: string; fingerprint: string } // Access Authen. On
  | { kind: 'plain'; guid: string };                                      // Access Authen. Off
type PtpReply = { code: number; params: number[]; data: Uint8Array };

scan(): Promise<{ host: string; ssh: boolean; plain: boolean }[]>; // unicast probe of the Wi-Fi /24 on ports 22 and 15740
hostKey(host: string): Promise<string>;      // 'SHA256:<unpadded base64>' of the SSH host key, no login
connect(host: string, t: Transport, friendlyName: string): Promise<void>; // SSH + both channels (or TCP) + PTP/IP init; no PTP ops
transaction(op: number, params: number[], dataOut?: Uint8Array): Promise<PtpReply>; // one PTP transaction, never throws on a PTP response code
download(contentId: number, fileRef: number, size: number, destUri: string): Promise<number>; // 0x923D loop, 4 MiB chunks, returns bytes written
disconnect(): Promise<void>;                 // CloseSession best effort, close channels and SSH
// events: onEvent { code, params }, onProgress { written, total }, onDisconnect { reason }
```

- One connection at a time; `connect` while connected disconnects first. Transactions are serialized natively.
- SSH: the host key fingerprint is compared **before** any credential is sent. Mismatch rejects `ERR_HOSTKEY` with the actual fingerprint in the message.
- Errors: `ERR_HOSTKEY`, `ERR_AUTH`, `ERR_INIT` (InitFail, pairing refused), `ERR_TIMEOUT` (30 s per reply; the connection is closed), `ERR_IO`, `ERR_PTP` (download only, message carries the hex code).
- Params are u32 as JS numbers. `fileRef = slot << 24 | fileId`. Cancel = `disconnect()`.
- `connect` with `{ kind: 'plain' }` binds both sockets to the Wi-Fi interface (needed on the camera AP).
- `download(..., chunkSize?)`: optional chunk size in bytes, default 4 MiB (smartphone mode passes 512 KiB).

BLE and camera AP (same module, docs/BLE.md):

```ts
type BleCamera = { id: string; name: string; rssi: number; pairing: boolean };
bleScan(seconds: number): Promise<BleCamera[]>;      // company id 0x012D, device type camera
blePair(id: string): Promise<{ id: string; name: string }>; // connect + pairing gate (system dialog), keeps the link
startCameraWifi(id: string): Promise<{ ssid: string; password: string }>; // CC08/CC09/CC06/CC07, 45 s timeout
joinCameraWifi(ssid: string, password: string): Promise<string>; // NEHotspotConfiguration, waits for SSID + gateway, returns gateway IPv4
leaveCameraWifi(ssid: string): Promise<void>;        // removeConfiguration
gpsStart(id: string): Promise<void>;                 // native, survives background and relaunch (state restoration)
gpsStop(): Promise<void>;
gpsStatus(): Promise<{ enabled: boolean; connected: boolean; lastSentAt: number | null; cameraEnabled: boolean | null; permission: 'unknown' | 'denied' | 'whenInUse' | 'always' }>;
// events: onBle { id, connected }, onGps { connected, lastSentAt, error? }
```
- Errors: `ERR_BLE_OFF` (Bluetooth off/unauthorized), `ERR_BLE_TIMEOUT`, `ERR_BLE_PAIRING`, `ERR_WIFI_START`, `ERR_WIFI_JOIN`.
- GPS runs fully native (CLLocationManager + CoreBluetooth); the peripheral id and enabled flag persist in UserDefaults so it resumes without JS.

### TS layer (`src/features/camera`)

```ts
type CameraFile = { fileId: number; path: string; name: string; folder: string; format: number; kind?: PhotoKind; size: number; modified: number };
type CameraContent = { contentId: number; createdUtc: number; files: CameraFile[] };

openSession(mode: 'pcRemote' | 'smartphone'): Promise<{ model: string; serial: string }>; // PTPIP.md §3 per mode
connectCamera(opts?: { homeOnly?: boolean }): Promise<{ model: string; serial: string }>;  // home network first (pcRemote to settings.camera.host, 5 s), else camera Wi-Fi (BLE wifi start → join → plain connect); homeOnly: PC Remote setup test, never the camera Wi-Fi
connectedMode(): 'smartphone' | 'pcRemote' | null;           // mode of the open connection
closeCamera(): Promise<void>;                                 // smartphone: leave transfer, end direct connection, leave Wi-Fi
listContents(): Promise<CameraContent[]>;                     // 0x923B first, 0x923C only if n > 0, cursor must advance
thumbnail(c: CameraContent, f: CameraFile): Promise<string>;  // 0x923E type 1, cached file:// uri (name includes contentId, createdUtc, fileId, size)
```

- PC Remote setup saves host/fingerprint/credentials, tests with `connectCamera({ homeOnly: true })` and restores the previous setup on failure.
- Home first: tried when `host` is set and the phone is on Wi-Fi (always when there is no `bleId`). Only `ERR_TIMEOUT`/`ERR_IO` fall back to camera Wi-Fi; `ERR_HOSTKEY`/`ERR_AUTH` are thrown. `settings.camera.mode` is only the mode last set up.
- While on the camera Wi-Fi, uploads pause (`offline`; with `immich.wifiOnly` off iOS may route them over cellular, but failed attempts would burn the retry budget); leaving it kicks the queue.

Wi-Fi import entries: `folder` = parent directory from `path` (e.g. `100MSDCF`), `mtime` = `modified`, `fetch(dest)` = `download(...)`. Without `importRaw`, `.ARW` files are left out before planning.

## 8. Design tokens (`src/design/tokens.ts`)

```ts
export const color = {
  bg: '#0A0A0B', surface: '#141416', surfaceRaised: '#1C1C1F', border: '#2A2A2E',
  text: '#F5F5F7', textSecondary: '#A1A1A6', textTertiary: '#6E6E73',
  accent: '#FFB547', accentPressed: '#E89F35', onAccent: '#1A1206',
  danger: '#FF5A52', success: '#4CD07D', overlay: 'rgba(0,0,0,0.6)',
} as const;
export const space = { xxs: 4, xs: 8, sm: 12, md: 16, lg: 24, xl: 32, xxl: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 20, pill: 999 } as const;
export const type = {
  largeTitle: { fontSize: 34, fontWeight: '700', letterSpacing: 0.4 },
  title: { fontSize: 22, fontWeight: '600' },
  body: { fontSize: 17, fontWeight: '400' },
  callout: { fontSize: 15, fontWeight: '500' },
  caption: { fontSize: 13, fontWeight: '400' },
  micro: { fontSize: 11, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase' },
  value: { fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
} as const;
export const motion = { fast: 120, base: 200, slow: 320 } as const; // ms, ease-out; sheets use springs
```
