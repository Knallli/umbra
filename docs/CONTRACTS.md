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

Uniqueness for de-dupe: `(file_name, file_size, file_mtime)`.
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
    offloadOriginals: boolean;                    // delete local original after verified upload
  };
};
```
Secret: SecureStore key `immich.apiKey`.

## 5. Immich

- Auth: header `x-api-key`. Required key permissions: `asset.upload`, `asset.read`, `asset.download`, `album.create`, `album.read`, `albumAsset.create`.
- Upload: `POST {url}/api/assets` multipart (`assetData`, `deviceAssetId` = `umbra-<photoId>-<variant>`, `deviceId` = `umbra-ios`, `fileCreatedAt`, `fileModifiedAt`), header `x-immich-checksum: <sha1 hex>`. Response `{ id, status: 'created' | 'duplicate' }`.
- Verification before any offload: `GET /api/assets/{id}` and compare its `checksum` (base64 SHA-1) with the local SHA-1. Only on a match may `local_uri` be deleted.
- Rehydrate: `GET /api/assets/{id}/original` → `Documents/originals/...`, then set `local_uri` again.
- Verify endpoint shapes against the server version at runtime (`GET /api/server/version`) and the docs at https://api.immich.app.

## 6. Routes (expo-router, `src/app`)

```
(tabs)/index      Bibliothek
(tabs)/import     Import
(tabs)/settings   Einstellungen
photo/[id]        Viewer (rating, flag, EXIF, share, export)
edit/[id]         Editor (modal, full screen)
```

## 7. Design tokens (`src/design/tokens.ts`)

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
