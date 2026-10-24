import { NEUTRAL_RECIPE, isNeutral, mergeRecipe, type Recipe } from '@/features/editor/recipe';
import { getDb, newId, parseRecipe, rowToPhoto, toAbs, toRel, type Flag, type Photo } from '@/lib/db';
import Storage from 'expo-sqlite/kv-store';
import { fileKey, isKnown, SAME_FILE_WINDOW, type Known } from '@/features/import/plan';
import { removeFile } from '@/lib/fs';
import { BEST_QUALITY, SHARP_MIN } from '@/features/culling/score';
import { bumpLibrary } from './store';

export type Filter = 'all' | 'picks' | 'rated' | 'rejected' | 'best' | 'blurry' | 'eyes' | 'bursts';
/** RAW = RAW or RAW+JPEG pair, JPEG = no RAW behind it. */
export type TypeFilter = 'all' | 'raw' | 'jpeg';
/** One grid entry; a RAW+JPEG pair is a single entry with the JPEG as cover. */
export type LibraryItem = Photo & { hasRaw: boolean; rawId: string | null; burstSize: number };
export type DaySection = { day: string; data: LibraryItem[] };
export type Album = { id: string; name: string; createdAt: string; count: number; coverThumb: string | null };
export type Preset = { id: string; name: string; recipe: Recipe; createdAt: string };

const now = () => new Date().toISOString();
const pad = (n: number) => String(n).padStart(2, '0');

/** Camera-local day from capture_date's own date part; falls back to the device-local day of created_at. */
export function dayKey(captureDate: string | null, createdAt: string): string {
  if (captureDate && /^\d{4}-\d{2}-\d{2}/.test(captureDate)) return captureDate.slice(0, 10);
  const d = new Date(createdAt);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const FILTER_SQL: Record<Filter, string> = {
  all: '1',
  picks: "p.flag = 'pick'",
  rated: 'p.rating > 0',
  rejected: "p.flag = 'reject'",
  // smart culling (CONTRACTS.md §9); rejected photos are never suggested
  best: `(p.burst_best = 1 OR (p.burst_id IS NULL AND p.quality >= ${BEST_QUALITY})) AND (p.sharpness IS NULL OR p.sharpness >= ${SHARP_MIN})
    AND COALESCE(p.eyes_closed, 0) = 0 AND p.flag IS NOT 'reject'`,
  blurry: `p.sharpness < ${SHARP_MIN} AND p.flag IS NOT 'reject'`,
  eyes: "p.eyes_closed > 0 AND p.flag IS NOT 'reject'",
  bursts: 'p.burst_best = 1',
};
const FILTER_KEYS = Object.keys(FILTER_SQL) as Filter[];

type Scope = { albumId?: string; type?: TypeFilter; sessionId?: string };
const scopeSql = (o: Scope) => [
  o.albumId ? ['p.id IN (SELECT photo_id FROM album_photos WHERE album_id = ?)', o.albumId] : null,
  o.sessionId ? ['p.session_id = ?', o.sessionId] : null,
].filter((x): x is string[] => !!x);

const TYPE_SQL: Record<TypeFilter, string> = {
  all: '1',
  raw: "(p.kind = 'raw' OR r.id IS NOT NULL)",
  jpeg: "(p.kind != 'raw' AND r.id IS NULL)",
};

const GRID_FROM = `FROM photos p
     LEFT JOIN photos r ON r.id = p.pair_id AND r.kind = 'raw' AND p.kind != 'raw'
     WHERE NOT (p.kind = 'raw' AND p.pair_id IS NOT NULL)`;

/** Grid entries per filter chip, within the album, session and type filter. */
export async function filterCounts(opts: Scope = {}): Promise<Record<Filter, number>> {
  const db = await getDb();
  const scope = scopeSql(opts);
  const row = await db.getFirstAsync<Record<Filter, number | null>>(
    `SELECT COUNT(*) AS "all", ${FILTER_KEYS.filter((k) => k !== 'all').map((k) => `SUM((${FILTER_SQL[k]})) AS ${k}`).join(', ')}
     ${GRID_FROM} AND ${TYPE_SQL[opts.type ?? 'all']} ${scope.map(([sql]) => `AND ${sql}`).join(' ')}`,
    scope.map(([, v]) => v),
  );
  return Object.fromEntries(FILTER_KEYS.map((k) => [k, row?.[k] ?? 0])) as Record<Filter, number>;
}

/** `burstId` shows every member of one burst (the filter is ignored); filter `bursts` shows one entry per burst. */
export async function listPhotos(opts: Scope & { filter?: Filter; burstId?: string } = {}): Promise<DaySection[]> {
  const db = await getDb();
  const scope = [...scopeSql(opts), ...(opts.burstId ? [['p.burst_id = ?', opts.burstId]] : [])];
  const rows = await db.getAllAsync<Record<string, any>>(
    `SELECT p.*, r.id AS raw_id,
       CASE WHEN p.burst_id IS NULL THEN 0 ELSE (SELECT COUNT(*) FROM photos b WHERE b.burst_id = p.burst_id) END AS burst_size
     ${GRID_FROM} AND (${opts.burstId ? '1' : FILTER_SQL[opts.filter ?? 'all']}) AND ${TYPE_SQL[opts.type ?? 'all']}
       ${scope.map(([sql]) => `AND ${sql}`).join(' ')}
     ORDER BY COALESCE(p.capture_date, p.created_at) DESC`,
    scope.map(([, v]) => v),
  );
  const sections: DaySection[] = [];
  for (const row of rows) {
    const item: LibraryItem = { ...rowToPhoto(row), rawId: row.raw_id, hasRaw: !!row.raw_id || row.kind === 'raw', burstSize: row.burst_size ?? 0 };
    const day = dayKey(item.captureDate, item.createdAt);
    const last = sections.at(-1);
    if (last?.day === day) last.data.push(item);
    else sections.push({ day, data: [item] });
  }
  return sections;
}

export async function getPhoto(id: string): Promise<Photo | null> {
  const row = await (await getDb()).getFirstAsync<Record<string, any>>('SELECT * FROM photos WHERE id = ?', [id]);
  return row ? rowToPhoto(row) : null;
}

/** Cover = what the grid shows; raw = what the editor decodes (itself for a RAW-only photo). */
export async function getPair(id: string): Promise<{ cover: Photo; raw: Photo | null } | null> {
  const p = await getPhoto(id);
  if (!p) return null;
  const sibling = p.pairId ? await getPhoto(p.pairId) : null;
  if (p.kind === 'raw') return { cover: sibling ?? p, raw: p };
  return { cover: p, raw: sibling?.kind === 'raw' ? sibling : null };
}

async function keysWhere(where: string): Promise<Known> {
  const rows = await (await getDb()).getAllAsync<{ file_name: string; file_size: number; file_mtime: number }>(
    `SELECT file_name, file_size, file_mtime FROM photos WHERE ${where}`,
  );
  const known: Known = new Map();
  for (const r of rows) {
    const key = fileKey({ name: r.file_name, size: r.file_size });
    known.set(key, [...(known.get(key) ?? []), r.file_mtime]);
  }
  return known;
}

export const existingKeys = () => keysWhere('1');

/** Keys of photos whose original is on this iPhone or in Immich (so nothing needs pulling from the camera). */
/** Keys of thumbnail-only camera rows (no local original, no Immich copy). */
export const cameraOnlyKeys = () => keysWhere('local_uri IS NULL AND immich_asset_id IS NULL');
export const originalKeys = () => keysWhere('local_uri IS NOT NULL OR immich_asset_id IS NOT NULL');

/** The row a camera file stands for (same name+size, mtime within the de-dupe window), if any. */
export async function findPhotoByFile(f: { name: string; size: number; mtime: number }): Promise<Photo | null> {
  const rows = await (await getDb()).getAllAsync<Record<string, any>>('SELECT * FROM photos WHERE file_name = ? AND file_size = ?', [f.name, f.size]);
  const row = rows.find((r) => Math.abs(r.file_mtime - f.mtime) <= SAME_FILE_WINDOW);
  return row ? rowToPhoto(row) : null;
}

/** Stamps rows whose file is on the card now with `at` and clears the stamp on rows whose file is gone. */
export async function markCameraSeen(files: { name: string; size: number; mtime: number }[], at: number) {
  const db = await getDb();
  const card = new Map<string, number[]>();
  for (const f of files) card.set(fileKey(f), [...(card.get(fileKey(f)) ?? []), f.mtime]);
  const rows = await db.getAllAsync<{ id: string; file_name: string; file_size: number; file_mtime: number; camera_seen_at: number | null }>(
    'SELECT id, file_name, file_size, file_mtime, camera_seen_at FROM photos',
  );
  const on: string[] = [];
  const off: string[] = [];
  for (const r of rows) {
    const here = isKnown(card, { name: r.file_name, size: r.file_size, mtime: r.file_mtime });
    if (here) on.push(r.id);
    else if (r.camera_seen_at !== null) off.push(r.id);
  }
  await db.withTransactionAsync(async () => {
    for (const id of on) await db.runAsync('UPDATE photos SET camera_seen_at = ? WHERE id = ?', [at, id]);
    for (const id of off) await db.runAsync('UPDATE photos SET camera_seen_at = NULL WHERE id = ?', [id]);
  });
  if (on.length || off.length) bumpLibrary();
}

const HIDDEN_KEY = 'immich.hidden';

/** Immich asset ids deleted in Umbra; the library sync leaves them out. */
export async function hiddenImmichIds(): Promise<Set<string>> {
  return new Set(JSON.parse((await Storage.getItemAsync(HIDDEN_KEY)) ?? '[]') as string[]);
}

/** Every Immich asset id some row already stands for (its original or its uploaded edit). */
export async function knownImmichIds(): Promise<Set<string>> {
  const rows = await (await getDb()).getAllAsync<{ a: string | null; e: string | null }>(
    'SELECT immich_asset_id AS a, immich_edit_asset_id AS e FROM photos WHERE immich_asset_id IS NOT NULL OR immich_edit_asset_id IS NOT NULL',
  );
  return new Set(rows.flatMap((r) => [r.a, r.e]).filter((x): x is string => !!x));
}

/**
 * Removes Immich-synced rows whose asset a camera-imported row already stands for (an import and a sync that
 * overlapped); the imported row wins and takes over rating and flag. Rows with an edit are kept.
 * Siblings of removed rows are unpaired so pairOrphans can re-link them.
 */
export async function dropImmichDuplicates(): Promise<number> {
  const db = await getDb();
  const dupes = await db.getAllAsync<Record<string, any>>(
    `SELECT p.* FROM photos p JOIN sessions s ON s.id = p.session_id
     WHERE s.source = 'immich' AND p.recipe IS NULL AND p.immich_asset_id IN (
       SELECT q.immich_asset_id FROM photos q JOIN sessions t ON t.id = q.session_id WHERE t.source != 'immich' AND q.immich_asset_id IS NOT NULL)`,
  );
  if (!dupes.length) return 0;
  for (const d of dupes) {
    await db.runAsync('UPDATE photos SET rating = MAX(rating, ?), flag = COALESCE(flag, ?) WHERE immich_asset_id = ? AND id != ?', [
      d.rating ?? 0, d.flag, d.immich_asset_id, d.id,
    ]);
  }
  const ids = dupes.map((r) => r.id as string);
  const marks = ids.map(() => '?').join(',');
  await db.runAsync(`UPDATE photos SET pair_id = NULL WHERE pair_id IN (${marks})`, ids);
  await db.runAsync(`DELETE FROM photos WHERE id IN (${marks})`, ids);
  await removeUnreferenced(dupes.map(rowToPhoto).flatMap((p) => [p.localUri, p.thumbUri, p.previewUri]));
  bumpLibrary();
  return ids.length;
}

const stem = (name: string) => name.replace(/\.[^.]*$/, '').toLowerCase();

/** Links unpaired RAW and JPEG/HEIF siblings from different sources, e.g. a camera RAW and its JPEG from Immich. */
export async function pairOrphans(): Promise<number> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string; file_name: string; kind: string; file_mtime: number }>(
    'SELECT id, file_name, kind, file_mtime FROM photos WHERE pair_id IS NULL',
  );
  const covers = new Map<string, typeof rows>();
  for (const r of rows) if (r.kind !== 'raw') covers.set(stem(r.file_name), [...(covers.get(stem(r.file_name)) ?? []), r]);
  let paired = 0;
  for (const raw of rows.filter((r) => r.kind === 'raw')) {
    const list = covers.get(stem(raw.file_name)) ?? [];
    const i = list.findIndex((c) => Math.abs(c.file_mtime - raw.file_mtime) <= SAME_FILE_WINDOW);
    if (i < 0) continue;
    const [cover] = list.splice(i, 1);
    await db.runAsync('UPDATE photos SET pair_id = ? WHERE id = ?', [cover.id, raw.id]);
    await db.runAsync('UPDATE photos SET pair_id = ? WHERE id = ?', [raw.id, cover.id]);
    paired++;
  }
  if (paired) bumpLibrary();
  return paired;
}

export async function createSession(source: string): Promise<string> {
  const id = newId();
  await (await getDb()).runAsync('INSERT INTO sessions(id, created_at, source, photo_count) VALUES (?, ?, ?, 0)', [id, now(), source]);
  return id;
}

export async function finishSession(id: string, photoCount: number) {
  await (await getDb()).runAsync('UPDATE sessions SET photo_count = ? WHERE id = ?', [photoCount, id]);
  bumpLibrary();
}

export async function getSession(id: string) {
  return (await getDb()).getFirstAsync<{ id: string; created_at: string; source: string; photo_count: number }>(
    'SELECT * FROM sessions WHERE id = ?',
    [id],
  );
}

export async function insertPhoto(p: Photo) {
  await (await getDb()).runAsync(
    `INSERT INTO photos(id, session_id, file_name, file_size, file_mtime, kind, pair_id, local_uri, preview_uri, thumb_uri,
       width, height, capture_date, metadata, rating, flag, recipe, edited_at, edit_uri, photos_asset_id,
       immich_asset_id, immich_edit_asset_id, sha1, camera_seen_at, created_at, merged_from, merge_mode)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      p.id, p.sessionId, p.fileName, p.fileSize, p.fileMtime, p.kind, p.pairId, toRel(p.localUri), toRel(p.previewUri), toRel(p.thumbUri),
      p.width, p.height, p.captureDate, p.metadata ? JSON.stringify(p.metadata) : null, p.rating, p.flag,
      p.recipe ? JSON.stringify(p.recipe) : null, p.editedAt, toRel(p.editUri), p.photosAssetId,
      p.immichAssetId, p.immichEditAssetId, p.sha1, p.cameraSeenAt, p.createdAt,
      p.mergedFrom ? JSON.stringify(p.mergedFrom) : null, p.mergeMode ?? null,
    ],
  );
}

const COLUMNS = {
  pairId: 'pair_id', localUri: 'local_uri', previewUri: 'preview_uri', thumbUri: 'thumb_uri', editUri: 'edit_uri',
  photosAssetId: 'photos_asset_id', immichAssetId: 'immich_asset_id', immichEditAssetId: 'immich_edit_asset_id', sha1: 'sha1',
  width: 'width', height: 'height', cameraSeenAt: 'camera_seen_at',
} as const;
const URI_FIELDS = new Set<string>(['localUri', 'previewUri', 'thumbUri', 'editUri']);

/** Narrow column update for pipeline code (import, upload, offload). */
export async function patchPhoto(id: string, patch: Partial<Pick<Photo, keyof typeof COLUMNS>>) {
  const keys = Object.keys(patch) as (keyof typeof COLUMNS)[];
  if (!keys.length) return;
  const values = keys.map((k) => (URI_FIELDS.has(k) ? toRel((patch[k] as string | null | undefined) ?? null) : (patch[k] ?? null)));
  await (await getDb()).runAsync(`UPDATE photos SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`, [...values, id]);
  bumpLibrary();
}

// Rating, flag and recipe apply to both halves of a RAW+JPEG pair (`pair_id = id` matches the sibling).
export async function setRating(id: string, rating: number) {
  const r = Math.min(5, Math.max(0, Math.round(rating)));
  await (await getDb()).runAsync('UPDATE photos SET rating = ? WHERE id = ? OR pair_id = ?', [r, id, id]);
  bumpLibrary();
}

export async function setFlag(id: string, flag: Flag | null) {
  await (await getDb()).runAsync('UPDATE photos SET flag = ? WHERE id = ? OR pair_id = ?', [flag, id, id]);
  bumpLibrary();
}

/** Stores the recipe (null when neutral) and the rendered full-res edit. */
export async function saveRecipe(id: string, recipe: Recipe | null, editUri: string | null) {
  const r = recipe && !isNeutral(recipe) ? recipe : null;
  await (await getDb()).runAsync(
    'UPDATE photos SET recipe = ?, edit_uri = ?, edited_at = ? WHERE id = ? OR pair_id = ?',
    [r && JSON.stringify(r), r ? toRel(editUri) : null, r ? now() : null, id, id],
  );
  bumpLibrary();
}

/** Deletes files no remaining row points at (pair members can share thumb/preview). */
async function removeUnreferenced(uris: (string | null)[]) {
  const db = await getDb();
  for (const uri of new Set(uris)) {
    if (!uri) continue;
    const rel = toRel(uri);
    const used = await db.getFirstAsync('SELECT 1 FROM photos WHERE ? IN (local_uri, preview_uri, thumb_uri, edit_uri) LIMIT 1', [rel]);
    if (!used) removeFile(uri);
  }
}

export async function deletePhoto(id: string) {
  const db = await getDb();
  const target = await db.getFirstAsync<Record<string, any>>('SELECT * FROM photos WHERE id = ?', [id]);
  if (!target) return;
  // a sibling from another source (camera RAW + JPEG from Immich) may hold the only copy of its original: unpair, keep it
  const rows = [target, ...(await db.getAllAsync<Record<string, any>>('SELECT * FROM photos WHERE pair_id = ? AND session_id = ?', [id, target.session_id]))];
  const ids = rows.map((r) => r.id as string);
  await db.runAsync('UPDATE photos SET pair_id = NULL WHERE pair_id = ?', [id]);
  await db.runAsync(`DELETE FROM photos WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  const photos = rows.map(rowToPhoto);
  const fromImmich = photos.flatMap((p) => [p.immichAssetId, p.immichEditAssetId].filter((x): x is string => !!x));
  if (fromImmich.length) await Storage.setItemAsync(HIDDEN_KEY, JSON.stringify([...(await hiddenImmichIds()), ...fromImmich]));
  await removeUnreferenced(photos.flatMap((p) => [p.localUri, p.previewUri, p.thumbUri, p.editUri]));
  bumpLibrary();
}

export async function createAlbum(name: string): Promise<string> {
  const id = newId();
  await (await getDb()).runAsync('INSERT INTO albums(id, name, created_at) VALUES (?,?,?)', [id, name.trim(), now()]);
  bumpLibrary();
  return id;
}

export async function addToAlbum(albumId: string, photoIds: string[]) {
  const db = await getDb();
  for (const pid of photoIds) await db.runAsync('INSERT OR IGNORE INTO album_photos(album_id, photo_id) VALUES (?,?)', [albumId, pid]);
  bumpLibrary();
}

export async function removeFromAlbum(albumId: string, photoIds: string[]) {
  const db = await getDb();
  for (const pid of photoIds) await db.runAsync('DELETE FROM album_photos WHERE album_id = ? AND photo_id = ?', [albumId, pid]);
  bumpLibrary();
}

export async function listAlbums(): Promise<Album[]> {
  const rows = await (await getDb()).getAllAsync<Record<string, any>>(
    `SELECT a.*, COUNT(ap.photo_id) AS count,
       (SELECT p.thumb_uri FROM album_photos x JOIN photos p ON p.id = x.photo_id WHERE x.album_id = a.id
        ORDER BY COALESCE(p.capture_date, p.created_at) DESC LIMIT 1) AS cover
     FROM albums a LEFT JOIN album_photos ap ON ap.album_id = a.id
     GROUP BY a.id ORDER BY a.created_at DESC`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, count: r.count, coverThumb: toAbs(r.cover) }));
}

const rowToPreset = (r: Record<string, any>): Preset => ({
  id: r.id,
  name: r.name,
  recipe: parseRecipe(r.recipe) ?? NEUTRAL_RECIPE,
  createdAt: r.created_at,
});

export async function listPresets(): Promise<Preset[]> {
  return (await (await getDb()).getAllAsync<Record<string, any>>('SELECT * FROM presets ORDER BY created_at')).map(rowToPreset);
}

export async function getPreset(id: string): Promise<Preset | null> {
  const row = await (await getDb()).getFirstAsync<Record<string, any>>('SELECT * FROM presets WHERE id = ?', [id]);
  return row ? rowToPreset(row) : null;
}

/** Presets never carry a crop. */
export async function createPreset(name: string, recipe: Recipe): Promise<string> {
  const id = newId();
  await (await getDb()).runAsync('INSERT INTO presets(id, name, recipe, created_at) VALUES (?,?,?,?)', [
    id, name.trim(), JSON.stringify(mergeRecipe(recipe, { crop: null })), now(),
  ]);
  return id;
}

export async function updatePreset(id: string, patch: { name?: string; recipe?: Recipe }) {
  const db = await getDb();
  if (patch.name !== undefined) await db.runAsync('UPDATE presets SET name = ? WHERE id = ?', [patch.name.trim(), id]);
  if (patch.recipe) await db.runAsync('UPDATE presets SET recipe = ? WHERE id = ?', [JSON.stringify(mergeRecipe(patch.recipe, { crop: null })), id]);
}

export async function deletePreset(id: string) {
  await (await getDb()).runAsync('DELETE FROM presets WHERE id = ?', [id]);
}
