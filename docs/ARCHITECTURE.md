# Architecture

Interfaces (recipe, native module, schema, settings, Immich, routes, tokens) are defined in [CONTRACTS.md](CONTRACTS.md) and not repeated here.

## Layers

```mermaid
flowchart TD
  A["src/app: expo-router screens (thin)"] --> B["src/features: import, library, editor, immich, settings"]
  B --> L["src/lib: db, settings, files, hashing"]
  B --> N["modules/image-engine (Swift: Core Image, Vision, ImageIO)"]
  L --> E["expo-file-system, expo-sqlite, expo-secure-store, expo-media-library"]
  B --> E
```

- Screens only compose feature components and read feature stores. No business logic, no direct native calls.
- Features own their logic, zustand stores and UI. They talk to storage through `src/lib` and to pixels only through `image-engine`.
- `image-engine` is stateless: file URI in, file URI or JSON out.
- Design tokens and primitives live in `src/design`; strings in `src/i18n/de.ts`.

## Data flow

```mermaid
flowchart LR
  P[Picked folder on camera card] --> I[Import]
  I -->|copy, hash, pair, de-dupe| O[(Documents/originals)]
  I -->|readMetadata, render 2048 + 400| D[(Documents/derived)]
  I --> DB[(SQLite)]
  DB --> Lib[Library / Viewer]
  Lib --> Ed[Editor: recipe]
  Ed -->|save recipe| DB
  Ed -->|render full res| X[Export: file, share sheet, Photos]
  I -->|queue original| Q[upload_queue]
  Ed -->|queue edit| Q
  Q --> Im[Immich]
  Im -->|checksum verified| Off[Offload: delete local original]
```

1. Import: list the picked directory, group by base name (RAW+JPEG pair), skip files matching `(file_name, file_size, file_mtime)`, copy to `originals`, SHA-1, `readMetadata`, generate thumb and preview, insert rows in one transaction per session.
2. Library: queries by capture day; images load from `derived` via `expo-image`.
3. Editor: works on the preview image for interactive rendering; the recipe is JSON in `photos.recipe`. Saving writes the recipe and queues an `edit` upload. Full-resolution `render` runs only on export or save-as-edit.
4. Export: `render(src, recipe, {format, quality})`, then share sheet and optionally `expo-media-library`. Original RAW export shares the file as is.
5. Immich: a queue worker uploads `pending` rows (respecting mode and Wi-Fi-only), records `immich_asset_id`, retries with backoff. Offload verifies the checksum first (CONTRACTS.md section 5).

## File layout on disk

```
Documents/
  originals/<sessionId>/<file_name>     never modified; removed only by verified offload
  derived/<photoId>/thumb.jpg           400 px
  derived/<photoId>/preview.jpg         2048 px
  derived/<photoId>/edit.jpg|heic       last saved render (edit_uri)
umbra.db                                expo-sqlite
```

`derived` is a cache: it can be regenerated from originals and recipes. Temporary renders go to the cache directory.

## Threading

- JS thread: UI state and orchestration only.
- Native module: every function runs on a background queue; CIContext is created once with a Metal device and reused. Slider drags render at preview size and cancel the previous request (latest wins).
- Long jobs (import, upload, batch export) run sequentially with a small concurrency limit (2-3 file operations) and report progress to a store.
- Animations and gestures use reanimated worklets; no image work on the UI thread.
- iOS suspends the app in the background; jobs must be resumable from DB state (`upload_queue`, import is idempotent via de-dupe).

## Error handling

- Native errors reject with `ERR_DECODE`, `ERR_ENCODE`, `ERR_IO`; features map them to German messages in `de.ts`.
- Import: a failed file is recorded and skipped, the session continues, a summary shows failures. Never abort a session for one bad file.
- Immich: network and 5xx errors retry with backoff (`attempts`, `next_attempt_at`); 401/403 stop the queue and show a settings hint; `last_error` is kept per row.
- Destructive operations (offload, delete) require verification first and fail closed.
- DB migrations run on startup via `PRAGMA user_version`; a failed migration blocks the app with an error screen instead of continuing on a partial schema.
- No telemetry: errors are logged locally only.

## Testing strategy

- Unit (jest): recipe helpers (`clampRecipe`, `mergeRecipe`, `isNeutral`), pairing, de-dupe, day grouping, queue state machine, Immich client with mocked `fetch`, offload checksum guard, migrations on in-memory SQLite.
- Native module: mocked in jest; correctness verified manually on device with a fixed set of sample ARW/JPEG files and golden-image comparison with tolerance (later, as XCTest in the module).
- Component tests for primitives (Slider zero-detent, reset) with React Native Testing Library.
- CI: typecheck, lint, jest. Device and Immich integration tests are manual before each TestFlight build.
