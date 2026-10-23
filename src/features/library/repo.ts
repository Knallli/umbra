import { NEUTRAL_RECIPE, isNeutral, mergeRecipe, type Recipe } from '@/features/editor/recipe';
import { getDb, newId, parseRecipe, rowToPhoto, toAbs, toRel, type Flag, type Photo } from '@/lib/db';
import { removeFile } from '@/lib/fs';
import { bumpLibrary } from './store';

export type Filter = 'all' | 'picks' | 'rated' | 'rejected';
/** One grid entry; a RAW+JPEG pair is a single entry with the JPEG as cover. */
export type LibraryItem = Photo & { hasRaw: boolean; rawId: string | null };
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
};

export async function listPhotos(opts: { filter?: Filter; albumId?: string } = {}): Promise<DaySection[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Record<string, any>>(
    `SELECT p.*, r.id AS raw_id FROM photos p
     LEFT JOIN photos r ON r.id = p.pair_id AND r.kind = 'raw' AND p.kind != 'raw'
     WHERE NOT (p.kind = 'raw' AND p.pair_id IS NOT NULL) AND ${FILTER_SQL[opts.filter ?? 'all']}
       ${opts.albumId ? 'AND p.id IN (SELECT photo_id FROM album_photos WHERE album_id = ?)' : ''}
     ORDER BY COALESCE(p.capture_date, p.created_at) DESC`,
    opts.albumId ? [opts.albumId] : [],
  );
  const sections: DaySection[] = [];
  for (const row of rows) {
    const item: LibraryItem = { ...rowToPhoto(row), rawId: row.raw_id, hasRaw: !!row.raw_id || row.kind === 'raw' };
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

export async function existingKeys(): Promise<Set<string>> {
  const rows = await (await getDb()).getAllAsync<{ file_name: string; file_size: number; file_mtime: number }>(
    'SELECT file_name, file_size, file_mtime FROM photos',
  );
  return new Set(rows.map((r) => `${r.file_name}|${r.file_size}|${r.file_mtime}`));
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
       immich_asset_id, immich_edit_asset_id, sha1, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      p.id, p.sessionId, p.fileName, p.fileSize, p.fileMtime, p.kind, p.pairId, toRel(p.localUri), toRel(p.previewUri), toRel(p.thumbUri),
      p.width, p.height, p.captureDate, p.metadata ? JSON.stringify(p.metadata) : null, p.rating, p.flag,
      p.recipe ? JSON.stringify(p.recipe) : null, p.editedAt, toRel(p.editUri), p.photosAssetId,
      p.immichAssetId, p.immichEditAssetId, p.sha1, p.createdAt,
    ],
  );
}

const COLUMNS = {
  pairId: 'pair_id', localUri: 'local_uri', previewUri: 'preview_uri', thumbUri: 'thumb_uri', editUri: 'edit_uri',
  photosAssetId: 'photos_asset_id', immichAssetId: 'immich_asset_id', immichEditAssetId: 'immich_edit_asset_id', sha1: 'sha1',
} as const;
const URI_FIELDS = new Set<string>(['localUri', 'previewUri', 'thumbUri', 'editUri']);

/** Narrow column update for pipeline code (import, upload, offload). */
export async function patchPhoto(id: string, patch: Partial<Pick<Photo, keyof typeof COLUMNS>>) {
  const keys = Object.keys(patch) as (keyof typeof COLUMNS)[];
  if (!keys.length) return;
  const values = keys.map((k) => (URI_FIELDS.has(k) ? toRel(patch[k] ?? null) : (patch[k] ?? null)));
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

export async function deletePhoto(id: string) {
  const db = await getDb();
  const rows = await db.getAllAsync<Record<string, any>>('SELECT * FROM photos WHERE id = ? OR pair_id = ?', [id, id]);
  if (!rows.length) return;
  await db.runAsync(`DELETE FROM photos WHERE id IN (${rows.map(() => '?').join(',')})`, rows.map((r) => r.id));
  // pair members share thumb/preview files, so de-duplicate
  const photos = rows.map(rowToPhoto);
  new Set(photos.flatMap((p) => [p.localUri, p.previewUri, p.thumbUri, p.editUri])).forEach(removeFile);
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
