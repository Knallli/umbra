import { Paths } from 'expo-file-system';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import type { MergeMode, PhotoMetadata } from 'image-engine';
import { NEUTRAL_RECIPE, mergeRecipe, type Recipe } from '@/features/editor/recipe';

export type { PhotoMetadata };
export type PhotoKind = 'raw' | 'jpeg' | 'heif';
export type Flag = 'pick' | 'reject';

export type Photo = {
  id: string;
  sessionId: string;
  fileName: string;
  fileSize: number;
  fileMtime: number;
  kind: PhotoKind;
  pairId: string | null;
  localUri: string | null; // null when offloaded to Immich
  previewUri: string;
  thumbUri: string;
  width: number;
  height: number;
  captureDate: string | null;
  metadata: PhotoMetadata | null;
  rating: number;
  flag: Flag | null;
  recipe: Recipe | null;
  editedAt: string | null;
  editUri: string | null;
  photosAssetId: string | null;
  immichAssetId: string | null;
  immichEditAssetId: string | null;
  sha1: string | null;
  /** Epoch ms the file was last seen on the camera card; null = not known to be there. */
  cameraSeenAt: number | null;
  createdAt: string;
  /** Source photo ids of a merge result (ADR 0014); absent/null = an ordinary photo. */
  mergedFrom?: string[] | null;
  mergeMode?: MergeMode | null;
  /** Smart-culling results (CONTRACTS.md §9); null/absent = not analysed yet. */
  culling?: Culling | null;
};

export type Culling = {
  aesthetics: number | null; // -1..1
  sharpness: number | null; // 0..1
  faces: number;
  eyesClosed: number;
  faceQuality: number | null;
  quality: number | null; // composite 0..1
  burstId: string | null;
  burstBest: boolean;
};

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

// The iOS container path can change across app updates, so the DB stores paths relative to Documents.
const base = () => Paths.document.uri.replace(/\/?$/, '/');
export const toRel = (uri: string | null) => (uri && uri.startsWith(base()) ? uri.slice(base().length) : uri);
export const toAbs = (rel: string | null) => (rel && !rel.includes('://') ? base() + rel : rel);

const SCHEMA_V1 = `
CREATE TABLE sessions(id TEXT PRIMARY KEY, created_at TEXT, source TEXT, photo_count INTEGER);
CREATE TABLE photos(
  id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions(id), file_name TEXT, file_size INTEGER, file_mtime INTEGER,
  kind TEXT CHECK(kind IN ('raw','jpeg','heif')), pair_id TEXT,
  local_uri TEXT, preview_uri TEXT, thumb_uri TEXT,
  width INTEGER, height INTEGER, capture_date TEXT, metadata TEXT,
  rating INTEGER DEFAULT 0, flag TEXT CHECK(flag IN ('pick','reject')),
  recipe TEXT, edited_at TEXT, edit_uri TEXT,
  photos_asset_id TEXT, immich_asset_id TEXT, immich_edit_asset_id TEXT, sha1 TEXT,
  created_at TEXT
);
CREATE INDEX photos_capture_date ON photos(capture_date);
CREATE INDEX photos_session_id ON photos(session_id);
CREATE UNIQUE INDEX photos_source_key ON photos(file_name, file_size, file_mtime);
CREATE TABLE albums(id TEXT PRIMARY KEY, name TEXT, created_at TEXT);
CREATE TABLE album_photos(
  album_id TEXT REFERENCES albums(id) ON DELETE CASCADE,
  photo_id TEXT REFERENCES photos(id) ON DELETE CASCADE,
  PRIMARY KEY(album_id, photo_id)
);
CREATE TABLE presets(id TEXT PRIMARY KEY, name TEXT, recipe TEXT, created_at TEXT);
CREATE TABLE upload_queue(
  id TEXT PRIMARY KEY, photo_id TEXT REFERENCES photos(id) ON DELETE CASCADE,
  variant TEXT CHECK(variant IN ('original','edit')),
  status TEXT CHECK(status IN ('pending','uploading','done','failed')),
  attempts INTEGER DEFAULT 0, last_error TEXT, next_attempt_at TEXT, created_at TEXT
);
CREATE INDEX upload_queue_due ON upload_queue(status, next_attempt_at);
`;

// 2: smart culling. Each statement is separate; ALTER TABLE ADD COLUMN takes one column at a time.
const SCHEMA_V2 = `
ALTER TABLE photos ADD COLUMN analysis_version INTEGER;
ALTER TABLE photos ADD COLUMN aesthetics REAL;
ALTER TABLE photos ADD COLUMN sharpness REAL;
ALTER TABLE photos ADD COLUMN faces INTEGER;
ALTER TABLE photos ADD COLUMN eyes_closed INTEGER;
ALTER TABLE photos ADD COLUMN face_quality REAL;
ALTER TABLE photos ADD COLUMN quality REAL;
ALTER TABLE photos ADD COLUMN feature_print TEXT;
ALTER TABLE photos ADD COLUMN burst_id TEXT;
ALTER TABLE photos ADD COLUMN burst_best INTEGER;
CREATE INDEX photos_burst_id ON photos(burst_id);
`;

// 3: where a photo is stored (CONTRACTS §3)
const SCHEMA_V3 = `
ALTER TABLE photos ADD COLUMN camera_seen_at INTEGER;
`;

// 4: HDR merge / focus stack results (ADR 0014)
const SCHEMA_V4 = `
ALTER TABLE photos ADD COLUMN merged_from TEXT;
ALTER TABLE photos ADD COLUMN merge_mode TEXT;
`;

const MIGRATIONS = [SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4];

export async function migrate(db: SQLiteDatabase) {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  for (let v = row?.user_version ?? 0; v < MIGRATIONS.length; v++) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(MIGRATIONS[v]);
      await db.execAsync(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

let dbPromise: Promise<SQLiteDatabase> | null = null;
export function getDb(): Promise<SQLiteDatabase> {
  dbPromise ??= openDatabaseAsync('umbra.db').then(async (db) => {
    await migrate(db);
    return db;
  });
  return dbPromise;
}

export type PhotoRow = Record<string, any>;

const parse = <T>(s: string | null): T | null => {
  try {
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
};

export const parseRecipe = (s: string | null): Recipe | null => {
  const r = parse<Partial<Recipe>>(s);
  return r ? mergeRecipe(NEUTRAL_RECIPE, r) : null;
};

export const rowToPhoto = (r: PhotoRow): Photo => ({
  id: r.id,
  sessionId: r.session_id,
  fileName: r.file_name,
  fileSize: r.file_size,
  fileMtime: r.file_mtime,
  kind: r.kind,
  pairId: r.pair_id,
  localUri: toAbs(r.local_uri),
  previewUri: toAbs(r.preview_uri)!,
  thumbUri: toAbs(r.thumb_uri)!,
  width: r.width,
  height: r.height,
  captureDate: r.capture_date,
  metadata: parse<PhotoMetadata>(r.metadata),
  rating: r.rating ?? 0,
  flag: r.flag,
  recipe: parseRecipe(r.recipe),
  editedAt: r.edited_at,
  editUri: toAbs(r.edit_uri),
  photosAssetId: r.photos_asset_id,
  immichAssetId: r.immich_asset_id,
  immichEditAssetId: r.immich_edit_asset_id,
  sha1: r.sha1,
  cameraSeenAt: r.camera_seen_at ?? null,
  createdAt: r.created_at,
  mergedFrom: parse<string[]>(r.merged_from),
  mergeMode: r.merge_mode ?? null,
  culling:
    r.analysis_version == null || r.analysis_version < 1
      ? null
      : {
          aesthetics: r.aesthetics ?? null,
          sharpness: r.sharpness ?? null,
          faces: r.faces ?? 0,
          eyesClosed: r.eyes_closed ?? 0,
          faceQuality: r.face_quality ?? null,
          quality: r.quality ?? null,
          burstId: r.burst_id ?? null,
          burstBest: r.burst_best === 1,
        },
});
