# Contracts

Shared interfaces between the layers. Change them here first, then in code.

## 1. Edit recipe (`src/features/editor/recipe.ts`)

Non-destructive. Stored as JSON per photo (`photos.recipe`) and per preset. All sliders are neutral at `0`.

```ts
export type HslBand = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';
export type CurvePoint = [x: number, y: number]; // both 0..1, sorted by x, always includes [0,0] and [1,1]
export type Aspect = 'free' | 'original' | '1:1' | '4:5' | '3:2' | '16:9';
export type GradeWheel = { hue: number; sat: number }; // hue 0..360, sat 0..100
export type MaskAdjust = { exposure: number; contrast: number; clarity: number; saturation: number; temperature: number };
// exposure -3..3 EV, others -100..100
export type MaskPrompt = { x: number; y: number; positive: boolean }; // normalized 0..1, top-left origin, relative to the uncropped image
export type Mask = { id: string; name: string; prompts: MaskPrompt[]; invert: boolean; feather: number; adjust: MaskAdjust };
// tap-to-select mask (SAM 2.1, ADR 0010). feather 0..100. 1..12 prompts, at least one positive. Max 8 masks per recipe.

export type Recipe = {
  version: 2;          // version-1 recipes are upgraded by clampRecipe (missing fields = neutral)
  exposure: number;    // EV, -3..3
  contrast: number;    // -100..100
  highlights: number;  // -100..100
  shadows: number;     // -100..100
  whites: number;      // -100..100
  blacks: number;      // -100..100
  texture: number;     // -100..100 fine detail (small radius local contrast)
  clarity: number;     // -100..100 midtone local contrast (large radius)
  dehaze: number;      // -100..100
  temperature: number; // -100..100 (cool..warm); RAW: relative to as-shot white balance
  tint: number;        // -100..100 (green..magenta)
  vibrance: number;    // -100..100
  saturation: number;  // -100..100
  sharpen: number;     // 0..100, on top of the decoder default
  noise: number;       // 0..100 luminance noise reduction (RAW: in the decoder)
  colorNoise: number;  // 0..100 color noise reduction
  vignette: number;    // -100..100 (darken..lighten), applied after crop
  grain: number;       // 0..100
  curve: CurvePoint[]; // master RGB curve, 2..8 points
  hsl: Record<HslBand, { h: number; s: number; l: number }>; // each -100..100
  grading: { shadows: GradeWheel; midtones: GradeWheel; highlights: GradeWheel; balance: number }; // balance -100..100
  subject: { fg: MaskAdjust; bg: MaskAdjust & { blur: number } } | null; // local edits on the detected subject / background, blur 0..100
  masks?: Mask[];      // tap-to-select masks, applied in order after `subject`; absent in recipes stored before them = none
  lensBlur?: { amount: number; range: number; focus: { x: number; y: number } | null } | null; // depth-based lens blur (ADR 0011), absent = none
  // amount 0..100 (100 = blur radius 2.5 % of the short side), range 0..100 (sharp depth band around the focus),
  // focus normalized 0..1, top-left origin, relative to the uncropped image; null = auto (subject, else nearest 10 % of the frame)
  crop: { x: number; y: number; w: number; h: number; angle: number; aspect: Aspect } | null;
  // x,y,w,h normalized 0..1 relative to the straightened image; angle in degrees -45..45
};
```

Exports: `NEUTRAL_RECIPE`, `NEUTRAL_MASK`, `SLIDER_RANGE`, `SLIDER_KEYS`, `isNeutral(r)`, `mergeRecipe(base, partial)`, `clampRecipe(r)`.
`clampRecipe` normalises `masks` (drops entries without id or positive prompt and duplicate ids, caps 8 masks / 12 prompts, clamps coordinates and sliders). `clampRecipe` clamps `lensBlur` (invalid focus = null; absent stays absent). The recipe is unchanged by scene detection (ADR 0013). A preset applies everything except `crop`, `masks` and `lensBlur` (specific to one photo); `isNeutral` is false while masks exist or `lensBlur.amount > 0`.

## 1b. Edit sync (`src/features/editor/sync.ts`, ADR 0013)

In-memory clipboard (`useEditClipboard`): `EditClip = { recipe: Recipe; auto: Recipe }`, the copied edit and what `autoEnhance` measures on that same photo (patch merged onto neutral). The editor copies, the library selection pastes.

```ts
type SyncGroup = 'light' | 'color' | 'effects' | 'details' | 'curve' | 'hsl' | 'grading' | 'subject';
syncRecipe(source, sourceAuto, target, targetAuto, groups: SyncGroup[], remeter: boolean): Recipe // pure
```

Groups: `light` = exposure, contrast, highlights, shadows, whites, blacks; `color` = temperature, tint, vibrance, saturation; `effects` = texture, clarity, dehaze, vignette, grain; `details` = sharpen, noise, colorNoise; `curve`, `hsl`, `grading`, `subject` as in the recipe. Unselected groups keep the target's values; `crop`, `masks` and `lensBlur` are never pasted.
With `remeter`, the metered fields (exposure, contrast, highlights, shadows, whites, blacks, temperature, tint) become `targetAuto[f] + (source[f] - sourceAuto[f])` (the user's offset from auto), clamped to the slider ranges; all other fields are copied as is. `applyEditToMany` (`src/features/export/export.ts`) pastes sequentially through `saveEdit`, calls `autoEnhance` on each target when `remeter` is set, reports progress, can be cancelled between photos and collects errors per photo.

## 2. Native module `image-engine` (`modules/image-engine`)

Swift, Core Image + Vision + ImageIO. JS entry `modules/image-engine/index.ts`, imported as `@/../modules/image-engine` or via the alias `image-engine` defined in tsconfig paths.

```ts
type RenderOptions = {
  maxDimension?: number;          // long edge in px; omit = full resolution
  format: 'jpeg' | 'heif';
  quality?: number;               // 0..1, default 0.9
  destUri?: string;               // file:// target; default = new file in cache dir
  hdr?: boolean;                  // default false. HEIF only: also writes an ISO gain map (HDR); RAW sources only. JPEG, non-RAW sources and files without extra range stay SDR.
};
render(srcUri: string, recipe: Recipe | null, opts: RenderOptions): Promise<string>; // returns file:// uri
autoEnhance(srcUri: string, opts?: { subject?: boolean }): Promise<Partial<Recipe> & { scene?: Scene }>; // never crop; subject only if opts.subject and a subject was found
// Scene = 'portrait' | 'landscape' | 'night' | 'snow' | 'sunset' | 'food' | 'architecture' | 'general'. `scene` is not a recipe field: callers split it off before merging the patch (ADR 0013).
histogram(uri: string): Promise<Histogram>; // of an already rendered image (the editor preview)
subjectMask(srcUri: string, opts?: { maxDimension?: number }): Promise<SubjectMask | null>; // null = no subject found

type Histogram = {
  r: number[]; g: number[]; b: number[]; luma: number[]; // 64 bins each, scaled so the tallest bin of all four is 1
  clipShadows: number; clipHighlights: number;         // fraction of pixels with any channel at 0 / at 1
};
type SubjectMask = {
  uri: string;                                      // file:// grayscale PNG at the preview size, white = subject
  box: { x: number; y: number; w: number; h: number }; // normalized, top-left origin, uncropped image
};
readMetadata(srcUri: string): Promise<PhotoMetadata>;

// Tap-to-select masks and on-demand models (ADR 0010)
maskEncode(srcUri: string): Promise<void>;   // SAM image encoder, once per source+mtime (cached, last 2); rejects ERR_MODEL_MISSING without the model
maskFromPrompts(srcUri: string, prompts: MaskPrompt[]): Promise<SubjectMask | null>; // prompt decoder, cheap per tap; PNG <= 768 px, null = nothing selected
type ModelStatus = { state: 'missing' | 'partial' | 'ready'; bytes: number; total: number }; // bytes on disk, total download size
modelStatus(id: string): Promise<ModelStatus>;
downloadModel(id: string): Promise<void>;    // resumes a partial download; verifies sha256 per file, compiles once; rejects ERR_CANCELLED | ERR_DOWNLOAD | ERR_CHECKSUM
cancelModelDownload(id: string): Promise<void>; // keeps the partial files for resume
deleteModel(id: string): Promise<void>;
onModelProgress(listener: ({ id, written, total }) => void): EventSubscription; // bytes, throttled to 10/s
// Manifest: modules/image-engine/models.json { models: [{ id, name, version, license, source, packages, files: [{ path, url, sha256, bytes }] }] }, exported as MODELS.
analyze(srcUri: string): Promise<PhotoAnalysis>; // culling signals, see below and docs/adr/0009-smart-culling.md

// Native view (same render path as render(), no files): <ImageEngineView/>
type ImageEngineViewProps = {
  src: string;                 // file:// uri of the original (RAW or other)
  recipe: Recipe | null;       // null = untouched source
  showOriginal?: boolean;      // draw the untouched source (compare)
  hdr?: boolean;               // EDR output when the screen has headroom > 1 (RAW only); ignored otherwise
  histogram?: boolean;         // emit onHistogram (default false)
  style?: ViewStyle;           // contentFit is always contain
  onRendered?: (e: { nativeEvent: { aspect: number; width: number; height: number; headroom: number } }) => void; // size of the drawn image, screen's potential EDR headroom (1 = SDR only); after every draw whose size changed
  onHistogram?: (e: { nativeEvent: Histogram }) => void;                                    // of the drawn image, <= 10 per second
};

type PhotoAnalysis = {
  version: number;                 // analysis algorithm version (1)
  width: number; height: number;   // size analysed (long edge <= 1024)
  aesthetics?: number;             // Vision overallScore, -1 (worst) .. 1 (best); incorporates failure and utility labels
  isUtility?: boolean;             // screenshots, receipts, documents: not necessarily bad, just not memorable
  sharpness?: number;              // 0..1 (1 = sharp) on the subject region; absent for a flat region (sky, blank wall)
  faces: { box: { x: number; y: number; w: number; h: number }; // normalized, top-left origin
           quality?: number;       // Vision face capture quality 0..1
           eyeRatio?: number;      // smaller eye aspect ratio of the two eyes
           eyesOpen?: boolean }[]; // eyeRatio >= 0.18; absent when the face is < 4 % of the image height or has no landmarks
  featurePrint?: { data: string; revision: number }; // VNGenerateImageFeaturePrintRequest vector (float32, base64) for burst/duplicate grouping
  failed: string[];                // Vision steps that threw ('aesthetics' | 'faces' | 'faceQuality' | 'sharpness' | 'featurePrint'); their fields are absent = unknown
};

type PhotoMetadata = {
  width: number; height: number;
  captureDate?: string;  // ISO 8601, from EXIF DateTimeOriginal (+ OffsetTimeOriginal)
  make?: string; model?: string; lens?: string;
  iso?: number; aperture?: number; shutter?: string; focalLength?: number;
  exposureTime?: number;  // seconds; absent in rows imported before ADR 0014 (read the file again)
  exposureBias?: number;  // EV, EXIF ExposureBiasValue; same
  subSecond?: number;     // fraction of a second of captureDate (EXIF SubSecTimeOriginal), e.g. 0.37; absent if the camera writes none
  latitude?: number; longitude?: number;
};

// HDR merge and focus stacking (ADR 0014)
mergePhotos(srcUris: string[], mode: 'hdr' | 'focus', outUri: string): Promise<{ uri: string; width: number; height: number }>;
cancelMerge(): Promise<void>;                       // stops at the next frame boundary; the pending mergePhotos rejects ERR_CANCELLED
onMergeProgress(listener: ({ fraction }) => void): EventSubscription; // 0..1, at most every 1 %
```

- `ImageEngineView` draws with Metal (`CAMetalLayer` + `CIRenderDestination`) at screen resolution from the decoder cache. Updates are coalesced: only the latest props are rendered. Histogram: `CIAreaHistogram` on the drawn image (sRGB-encoded). With `hdr` and `UIScreen.potentialEDRHeadroom > 1` it decodes RAW with extended range and tone-maps to `currentEDRHeadroom` (`rgba16Float`, extended linear Display P3), else it is SDR (`bgra8`, Display P3). `render()` stays the export path; both share `Pipeline.build`, so preview == export.
- RAW (`.arw`, `.dng`) is decoded with `CIRAWFilter` (decoder version 9 / 9DNG when offered by `supportedDecoderVersions`, else the default), everything else with `CIImage(contentsOf:)` with orientation applied.
- Render order (linear scene-referred first, then tone, then colour):
  1. Decode. RAW: `CIRAWFilter` with `exposure` (linear EV), white balance via `neutralTemperature`/`neutralTint` (as-shot + recipe temperature/tint; RAW tint is scaled 0.3 so ±100 is a strong but usable shift), highlight recovery and lens correction where supported, `noise`/`colorNoise` mapped onto the decoder noise reduction (post-decode stand-ins when the decoder lacks the control: `CINoiseReduction` for luminance, a chroma-only blur for colour; v9 has no colour NR). Other files: `CIImage`, then exposure and temperature/tint as filters.
  2. Linear float (extended linear sRGB, no clipping): highlights/shadows (luminance-masked gain; mask from an edge-aware guided filter, no halos) → dehaze → clarity, texture (detail = encoded luma minus its guided-filter base, applied as a luminance gain in linear).
  3. Tone: whites, blacks, contrast, user curve in one 1D LUT on gamma-encoded values.
  4. Colour: HSL cube → grading cube (3 wheels, luminance-weighted, `balance` shifts the split) → vibrance → saturation. Cubes are defined in Display P3 and extrapolate, so wide-gamut and HDR values are not clipped.
  5. Subject: if `subject` is set and a mask exists, the image is adjusted twice (fg, bg incl. blur) and blended with the feathered mask. No mask = skipped.
  5b. Masks: for each `recipe.masks` entry with a non-neutral `adjust`, the mask is computed from its prompts (cache key source + mtime + prompts), upsampled from SAM's 256 px logits (bilinear, so edges keep sub-pixel position), inverted, feathered (Gaussian, `feather` 100 = 2 % of the short side) and used to blend the locally adjusted image over the image. Masks whose model is not downloaded are skipped (preview == export either way).
  5c. Lens blur: if `lensBlur.amount > 0` and the depth model is downloaded, Depth Anything V2 Small runs once per source + mtime on the uncropped image (518 x 392, frame squeezed; cached, last 2) and its output is normalized per image to 0..1 (1 = near). The depth is upsampled to the working size and edge-refined with a cross-guided filter (guide = image luma, radius 1 % of the short side), then `w = clamp((|d - d_focus| - band) / 0.1, 0, 1)` with `band = range / 100 * 0.35` drives a `CIMaskedVariableBlur` of radius `amount / 100 * 0.025 * ref`. `d_focus` = median of the 5 x 5 depth neighbourhood at `focus`, or for auto the median depth inside the Vision subject, else the 90th percentile. Model missing = skipped (preview == export either way). No JS function: depth is computed lazily on the render queue.
  6. Straighten + crop → vignette → sharpen → grain → resize → encode. Radii (clarity, sharpen, grain, blur) scale with the image size so preview and export match.
  Metadata (EXIF, GPS) is copied into the output, orientation reset to up.
- HDR export (`hdr: true`, HEIF, RAW source): the recipe is rendered twice (decoder `extendedDynamicRangeAmount` 0 for the SDR base, 1 for the HDR image) and written with `CIContext.writeHEIFRepresentation(…, options: [.hdrImage: hdr])`, which stores an ISO gain map. See `docs/adr/0008-metal-preview-hdr-guided-filter.md`.
- Subject masks: Vision `VNGenerateForegroundInstanceMaskRequest` (all instances), fallback person segmentation, then attention saliency. Cached per source in memory. The foreground request does not run in the simulator, so the simulator gets the fallbacks.
- `autoEnhance` measures a linear proxy (≤ 512 px): exposure from log-average luminance toward 0.18 with a P99.5 highlight guard, whites/blacks from the P0.5/P99.5 points, contrast from the spread of log luminance, shadows/highlights from the mass below/above thresholds, white balance from shades-of-gray (p = 6; skin hues excluded when a large face is present; tint with deadzone 8 and cap ±20) blended with the camera's as-shot value, vibrance toward a target mean chroma with skin-tone protection, mild dehaze when the dark channel is high. With `subject`, exposure is metered mostly on the subject and a mild `subject` adjustment (fg lift + clarity, bg slightly darker and less saturated) is returned. See `docs/adr/0007-raw-development.md`. The metering targets are tuned per detected scene (Vision classification, face coverage and luminance; `general` = the untuned values above), see `docs/adr/0013-scene-adaptive-auto-and-edit-sync.md`.
- `analyze` runs on the engine's serial queue on a <= 1024 px decode (ImageIO thumbnail; RAW uses the embedded preview when it is >= 800 px, else a reduced-size decode). Each Vision step is independent; a failing one is listed in `failed` and never rejects the call. Only decode errors reject (`ERR_DECODE`). Sharpness is the share of gradient energy that an extra blur destroys, measured on the largest face (+20 %), else the attention-saliency box, else the central half, scaled so 0.3 and more = 1. See ADR 0009.
- `mergePhotos`: `hdr` takes 2 to 9 frames, `focus` 2 to 15 (more rejects `ERR_DECODE`); all frames must have the same pixel size, `hdr` needs RAW frames (else `ERR_DECODE`), `outUri` must not exist or be a source (`ERR_IO`). Decoding: highlight recovery off, the reference frame's as-shot white balance for all frames. Output: one 16-bit half-float TIFF (LZW) in extended linear sRGB at `outUri`, full size, scene-linear and not clamped (values above 1 are kept), with the reference frame's EXIF and GPS (HDR: the middle exposure, focus: the first frame). `Source.decode` reads it like any non-RAW file. Frames are decoded linear (`boostAmount` 0, `extendedDynamicRangeAmount` 1), aligned on 1024 px proxies with `VNHomographicImageRegistrationRequest` (fallback translational, then identity) and folded one at a time into a half-float accumulator. HDR: gain from t x ISO / N^2 refined by the median ratio of well-exposed pixels, per-pixel hat weight on the frame's own value, deghosting against the reference. Focus: gradient energy of the encoded luminance, smoothed, cubed, refined with the guided filter. It runs on its own serial queue so the editor keeps responding. See `docs/adr/0014-hdr-merge-and-focus-stacking.md`.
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
  created_at TEXT,
  -- migration 2, smart culling (§9); all NULL = not analysed / unknown
  analysis_version INTEGER NULL,    -- NULL = pending; -1 = analysis failed (retried on the next launch)
  aesthetics REAL NULL,             -- -1..1
  sharpness REAL NULL,              -- 0..1
  faces INTEGER NULL,               -- number of faces found
  eyes_closed INTEGER NULL,         -- faces with closed eyes
  face_quality REAL NULL,           -- mean face capture quality 0..1
  quality REAL NULL,                -- composite 0..1, see §9
  feature_print TEXT NULL,          -- '<revision>:<base64 float32 vector>'
  burst_id TEXT NULL,               -- shared by the members of a burst
  burst_best INTEGER NULL,          -- 1 on the best member of a burst
  -- migration 3, storage locations
  camera_seen_at INTEGER NULL,      -- epoch ms the file was last seen on the camera card; NULL = not known to be there
  -- migration 4, HDR merge / focus stack results (ADR 0014)
  merged_from TEXT NULL,            -- JSON array of the source photo ids (the library items that were selected); NULL = ordinary photo
  merge_mode TEXT NULL              -- 'hdr' | 'focus'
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

A merge result is an ordinary row with `kind = 'jpeg'` (the CHECK allows no new kind; `jpeg` means "any non-RAW file"), a `.tiff` original under `originals/<session>`, session source "Zusammengeführt", and its own thumb/preview rendered like an import. The source rows are not touched.

Uniqueness for de-dupe: same `(file_name, file_size)` and `file_mtime` within 36 h. FAT timestamps over USB and the camera's Wi-Fi timestamps differ by up to the camera/phone time-zone gap, so an exact mtime match would miss the same file across sources; name+size alone would swallow a new uncompressed ARW (constant size) after the file number resets.
Storage locations (`src/features/library/storage.ts`): `storageOf(photo)` derives `{ camera, iphone, photos, cloud }` = `camera_seen_at` set, `local_uri` set, `photos_asset_id` set, `immich_asset_id` set. `storageLabel` gives "Nur Kamera", "Nur iPhone", "Nur Cloud", "iPhone + Cloud", "Kamera + iPhone", "Kamera + Cloud", "Überall". Photos is shown as a sub-hint, not as a place. `camera_seen_at` is set at camera import and refreshed whenever the card is listed (`listCatalog`): rows whose file (name+size, mtime within 36 h) is on the card get `now`, rows whose file is gone get NULL.
Camera-only rows: automatic pull (§7) inserts rows with `local_uri` NULL, `camera_seen_at` set, thumb = preview = the camera's own thumbnail, in a session whose source is the camera model. Code that needs the file must go through `ensureOriginal` (never read `local_uri` blindly): the Immich upload queue, culling analysis and offload already skip rows without `local_uri`.
Original sources (`ensureOriginal(photoId)`, `src/features/immich/offload.ts`), in order: the local file, Immich (`immich_asset_id` and `sha1` set; checksum verified), the camera card (`camera_seen_at` set; connects, downloads that one file, verifies size, fills `local_uri`, `sha1`, sharp thumb/preview, then Photos and Immich like an import). The first source that delivers wins. Failures throw `OriginalError` with `code` `notFound | unavailable | immichFailed | cameraFailed | checksum`; the UI maps them to German reasons. The editor always works on the original on the iPhone.
RAW+JPEG pair: same base name (`DSC01234.ARW` + `DSC01234.JPG`) in one import → `pair_id` set on both; the grid shows the JPEG as the cover with a "RAW" badge, the editor uses the RAW.

## 4. Settings (`expo-sqlite/kv-store`, key `settings`, JSON) and secrets (`expo-secure-store`)

```ts
type Settings = {
  saveToPhotos: boolean;                          // import + saved edits also go to the iOS Photos app
  photosAlbumName: string;                        // default 'Umbra'
  exportFormat: 'jpeg' | 'heif'; exportQuality: number; // default 'jpeg', 0.9
  exportHdr: boolean;                              // default false; HEIF export of RAW edits with a gain map (RenderOptions.hdr), ignored for JPEG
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
    autoPull: {
      mode: 'off' | 'previews' | 'jpeg' | 'raw' | 'raw+jpeg'; // default 'previews'; previews = thumbnail rows only, the others also pull originals
      trigger: 'open' | 'open+ble';               // default 'open+ble'
      onlyNewSince: number | null;                // epoch ms, ignore shots created before; null = everything not yet known
      skipLowPower: boolean;                      // default true; reserved: not enforced until expo-battery is installed
    };
  };
};
```
Secrets: SecureStore keys `immich.apiKey`, `camera.user`, `camera.password`.

## 4b. On-device models (ADR 0010)

Not a setting: `Application Support/image-engine-models/<id>/` (excluded from the iCloud backup) holds `compiled/<package>.mlmodelc` and a `ready` marker with the manifest version. Settings → Import & Speicher → "KI-Modelle" lists each model with its size and a delete button. Models: `sam2.1-tiny` (80 MB, masks), `depth-anything-v2-small` (50 MB, lens blur, ADR 0011).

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
(tabs)/settings/index     Einstellungen (grouped overview)
(tabs)/settings/camera    Kamera (connection, Wi-Fi import, GPS)
(tabs)/settings/library   Import & Speicher
(tabs)/settings/export    Export
(tabs)/settings/immich    Immich-Backup
(tabs)/settings/about     Über
camera/browse     Card browser over Wi-Fi (thumbnails, select, import)
Library query params: `filter` (all | picks | rated | rejected | best | blurry | eyes | bursts), `session` (session id, shows that import only), `t` (any value, re-applies identical params).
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
bleWatch(id: string): Promise<void>;                 // connection request to the camera without waiting; `onBle` reports it
gpsStop(): Promise<void>;
gpsStatus(): Promise<{ enabled: boolean; connected: boolean; lastSentAt: number | null; cameraEnabled: boolean | null; permission: 'unknown' | 'denied' | 'whenInUse' | 'always' }>;
// events: onBle { id, connected }, onGps { connected, lastSentAt, error? }
```
- Errors: `ERR_BLE_OFF` (Bluetooth off/unauthorized), `ERR_BLE_TIMEOUT`, `ERR_BLE_PAIRING`, `ERR_WIFI_START`, `ERR_WIFI_JOIN`.
- GPS runs fully native (CLLocationManager + CoreBluetooth); the peripheral id and enabled flag persist in UserDefaults so it resumes without JS.
- GPS is energy-efficient: location updates run only while the BLE link to the camera is up. Accuracy is Best until a fix with horizontalAccuracy <= 50 m arrives (and again when the fix is older than 120 s; a still phone gets no new fix with the filter, so the last fix is re-sent as keepalive up to that age), then NearestTenMeters with a 10 m distance filter and `.otherNavigation`. DD11 goes out when the position moved >= 10 m since the last sent fix, otherwise every 30 s as keepalive. While the link is down the updates stop only with "Always" permission; with "When In Use" iOS cannot start them from the background, so a cheap session (Kilometer accuracy, 500 m filter) keeps running and switches to the precise mode when the link comes up.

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

Automatic pull (`autopull.ts`, `pullPlan.ts`, `previews.ts`, `originals.ts`; ADR 0012):

```ts
planAutoPull(contents, known, haveOriginal, mode, since): { previews: CameraContent[]; originals: CameraFile[] }; // pure
runAutoPull(reason: 'open' | 'ble'): Promise<void>;   // single-flight, cooldown 2 min (open) / 20 s (ble)
startAutoPull(): () => void;                           // app active + BLE `connected` event for settings.camera.bleId
withCamera(fn, { homeOnly? }): Promise<T>;             // serialized session lane; reuses an open session, else connects and closes
fetchFromCamera(photo, onProgress?): Promise<string>;  // one original for ensureOriginal
```
- A pass lists the card (`listCatalog`), then inserts thumbnail rows for shots without a row (newest first), then, in the jpeg/raw modes, downloads originals for rows without one (newest first). Files with a row or an original are skipped, so an aborted pass resumes.
- `since` = max(`onlyNewSince`, watermark). The watermark (kv `camera.pullWatermark`) is the newest shot of the last complete pass, held back before failed shots; photos deleted in Umbra do not come back. Rows that already exist are still upgraded to originals regardless of `since`.
- `open` never joins the camera Wi-Fi (home network only, `connectCamera({ homeOnly: true })`, an unreachable camera is silent); `ble` (camera just switched on while the app is open) may join it. No pass starts while another session (card browser) is open. Immich uploads pause on the camera Wi-Fi as before.
- First run: with no watermark stored yet (and no `onlyNewSince`), the watermark starts at the newest shot on the card, so only shots taken afterwards come in.
- Import vs. thumbnail rows: the USB/Wi-Fi import and the card browser treat only files with a local original or an Immich copy as already imported. A file that matches a thumbnail row completes that row (`adoptOriginal`) instead of inserting one. The Immich library sync links a thumbnail row to a matching Immich asset (`immich_asset_id`, `sha1`).
- Download integrity (camera and import): copy size must equal the card's size, and `Engine.readMetadata` must decode the file before `local_uri` is set; otherwise the copy is deleted and the row is left as it was. After that, thumbnails, Photos and Immich are best effort.
- `ensureOriginal`/`fetchFromCamera` abort a running pass (`stopAutoPull`) and wait for it; `pullOriginal` re-reads the row inside the session lane.
- The library shows a status pill with cancel; the pass aborts the download with `disconnect()`.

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

## 9. Smart culling (`src/features/culling`)

Runs on device right after import and as a backfill when the library opens; see `docs/adr/0009-smart-culling.md`.

- Queue: `kickAnalysis()` analyses photos with a local original and `analysis_version` NULL or < current, newest first, one at a time, then re-groups bursts for the touched days. RAW+JPEG pairs: only the cover (non-RAW) row is analysed. A failed photo gets `analysis_version = -1` and is not retried in the same run. State for the UI: `useCulling` `{ running, done, total }`.
- Pure logic (unit-tested): `qualityOf(a)`, `isBlurry(sharpness)`, `groupBursts(items)`, `bestOfBurst(items)`.
- Thresholds (`src/features/culling/score.ts`): blurry = `sharpness < 0.3`; closed eyes = a face with `eyeRatio < 0.18`; burst = consecutive capture times <= 2 s apart AND feature-print distance < 0.55 (<= 1 s when either print is missing); best single = quality >= 0.6.
- `quality` = mean of the known parts of: sharpness, `(aesthetics + 1) / 2`, face quality. Best of burst = highest `quality` after -0.3 for blurry and -0.3 for closed eyes; ties go to the earlier frame.
- Library filters (counts follow the album/type filter; rejected photos never count as suggestions):
  - `best`: `burst_best = 1`, or not in a burst and `quality >= 0.6`; in both cases not blurry, no closed eyes, not rejected
  - `blurry`: `sharpness < 0.3`, not rejected
  - `eyes`: `eyes_closed > 0`, not rejected
  - `bursts`: one grid entry per burst (its best member, `burstSize` members); tapping it opens the burst (`burstId` scope), all members
- Import summary: `ImportSummary.sessionId`. The result card shows the analysis progress, then "X Serien, Y unscharf" with a button into the library (`filter` + `session`) and "Unscharfe ablehnen" (flag `reject` on unflagged blurry photos of that import, undoable; never deletes).
