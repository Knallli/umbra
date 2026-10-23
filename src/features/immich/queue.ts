import { AppState } from 'react-native';
import { File } from 'expo-file-system';
import { getNetworkStateAsync, NetworkStateType } from 'expo-network';
import Storage from 'expo-sqlite/kv-store';
import { getPhoto, getSession, patchPhoto } from '@/features/library/repo';
import { bumpLibrary } from '@/features/library/store';
import { getSettings } from '@/features/settings/settings';
import { getDb, newId, type Photo } from '@/lib/db';
import { getClient, type ImmichClient } from './client';
import { offloadEligible } from './offload';

export type Variant = 'original' | 'edit';
type Row = { id: string; photo_id: string; variant: Variant; attempts: number };

export const MAX_ATTEMPTS = 8;
const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 6 * 3600_000;

/** Delay before the next try, given the number of failures so far: 30s, 60s, 2m, ... capped at 6h. */
export const backoffMs = (failures: number) => Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** failures);

/** State after a failed attempt: retry later, or give up after MAX_ATTEMPTS. */
export function afterFailure(attempts: number, nowMs: number) {
  const n = attempts + 1;
  return { attempts: n, status: n >= MAX_ATTEMPTS ? ('failed' as const) : ('pending' as const), nextAttemptAt: new Date(nowMs + backoffMs(attempts)).toISOString() };
}

/** Idempotent: a pending or in-flight job for the same photo+variant is reused. */
export async function enqueue(photoId: string, variant: Variant): Promise<string> {
  const db = await getDb();
  const open = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM upload_queue WHERE photo_id = ? AND variant = ? AND status IN ('pending','uploading')",
    [photoId, variant],
  );
  if (open) return open.id;
  const id = newId();
  const now = new Date().toISOString();
  await db.runAsync(
    "INSERT INTO upload_queue(id, photo_id, variant, status, attempts, next_attempt_at, created_at) VALUES (?,?,?,'pending',0,?,?)",
    [id, photoId, variant, now, now],
  );
  return id;
}

export async function queueStats() {
  const rows = await (await getDb()).getAllAsync<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM upload_queue GROUP BY status');
  const stats = { pending: 0, uploading: 0, done: 0, failed: 0 };
  for (const r of rows) stats[r.status as keyof typeof stats] = r.n;
  return stats;
}

export async function retryFailed() {
  await (await getDb()).runAsync(
    "UPDATE upload_queue SET status = 'pending', attempts = 0, next_attempt_at = ? WHERE status = 'failed'",
    [new Date().toISOString()],
  );
}

const localDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Album ids are cached per server+name so each album is looked up or created once. */
async function albumId(client: ImmichClient, url: string, name: string): Promise<string> {
  const key = `immich.album.${url}|${name}`;
  const cached = await Storage.getItemAsync(key);
  if (cached) return cached;
  const id = (await client.findAlbum(name) ?? (await client.createAlbum(name))).id;
  await Storage.setItemAsync(key, id);
  return id;
}

async function addToConfiguredAlbum(client: ImmichClient, photo: Photo, assetId: string) {
  const { immich } = await getSettings();
  let name: string;
  if (immich.album.kind === 'fixed') name = immich.album.name;
  else if (immich.album.kind === 'perSession') name = `Umbra ${localDay((await getSession(photo.sessionId))?.created_at ?? photo.createdAt)}`;
  else return;
  try {
    await client.addToAlbum(await albumId(client, immich.url, name), [assetId]);
  } catch (e) {
    await Storage.removeItemAsync(`immich.album.${immich.url}|${name}`); // album may have been deleted server-side
    throw e;
  }
}

async function uploadOne(client: ImmichClient, row: Row) {
  const photo = await getPhoto(row.photo_id);
  if (!photo) return;
  const uri = row.variant === 'original' ? photo.localUri : photo.editUri;
  if (!uri) return; // already offloaded, or edit since reset: nothing to send
  const file = new File(uri);
  const sha1 = row.variant === 'original' && photo.sha1 ? photo.sha1 : await file.digest('SHA-1');
  const created = photo.captureDate ?? photo.createdAt;
  const res = await client.uploadAsset({
    file,
    sha1,
    deviceAssetId: `umbra-${photo.id}-${row.variant}`,
    fileCreatedAt: created,
    fileModifiedAt: row.variant === 'original' ? new Date(photo.fileMtime).toISOString() : (photo.editedAt ?? created),
  });
  await patchPhoto(photo.id, row.variant === 'original' ? { immichAssetId: res.id } : { immichEditAssetId: res.id });
  await addToConfiguredAlbum(client, photo, res.id);
}

let running: Promise<{ done: number; failed: number; skipped?: 'off' | 'offline' | 'wifi' }> | null = null;

/** Single-flight: concurrent callers share the running pass. */
export function processQueue() {
  running ??= run().finally(() => (running = null));
  return running;
}

type Skip = 'off' | 'offline' | 'wifi';

let onCameraWifi = false;
/** The camera's Wi-Fi has no internet, so iOS would upload over cellular; leaving it resumes the queue. */
export function setCameraWifi(on: boolean) {
  onCameraWifi = on;
  if (!on) void kickQueue();
}

/** Why uploading is not allowed right now, if at all. Settings are re-read every call. */
export async function skipReason(): Promise<Skip | undefined> {
  const { immich } = await getSettings();
  if (immich.mode === 'off') return 'off';
  const net = await getNetworkStateAsync();
  if (!net.isConnected || net.isInternetReachable === false) return 'offline';
  if (immich.wifiOnly && (onCameraWifi || (net.type !== NetworkStateType.WIFI && net.type !== NetworkStateType.ETHERNET))) return 'wifi';
}

async function run() {
  const out: { done: number; failed: number; skipped?: Skip } = { done: 0, failed: 0 };
  const first = await skipReason();
  if (first) return { ...out, skipped: first };

  const db = await getDb();
  await db.runAsync("UPDATE upload_queue SET status = 'pending' WHERE status = 'uploading'"); // left over from a killed app
  const client = await getClient();
  for (;;) {
    if (out.done + out.failed && (await skipReason())) break; // settings or network changed mid-pass
    const row = await db.getFirstAsync<Row>(
      "SELECT id, photo_id, variant, attempts FROM upload_queue WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY created_at LIMIT 1",
      [new Date().toISOString()],
    );
    if (!row) break;
    await db.runAsync("UPDATE upload_queue SET status = 'uploading' WHERE id = ?", [row.id]);
    try {
      await uploadOne(client, row);
      await db.runAsync("UPDATE upload_queue SET status = 'done', last_error = NULL WHERE id = ?", [row.id]);
      out.done++;
      if (row.variant === 'original') await offloadEligible().catch(() => undefined); // back under the quota right away, not after the whole pass
    } catch (e) {
      const f = afterFailure(row.attempts, Date.now());
      await db.runAsync('UPDATE upload_queue SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ?', [
        f.status, f.attempts, f.nextAttemptAt, String(e instanceof Error ? e.message : e), row.id,
      ]);
      out.failed++;
    }
    bumpLibrary();
  }
  await offloadEligible().catch(() => undefined); // also catches leftovers from a pass the app was killed in
  return out;
}

/** Call after import/save: uploads right away in 'auto' mode, does nothing otherwise. */
export async function kickQueue() {
  if ((await getSettings()).immich.mode === 'auto') await processQueue().catch(() => undefined);
}

/** Call once at app start: runs the queue (auto mode) now and whenever the app returns to the foreground. */
export function startAutoUpload() {
  void kickQueue();
  const sub = AppState.addEventListener('change', (s) => s === 'active' && void kickQueue());
  return () => sub.remove();
}
