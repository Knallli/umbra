import { File } from 'expo-file-system';
import { getPhoto, patchPhoto } from '@/features/library/repo';
import { getSettings } from '@/features/settings/settings';
import { getDb, type Photo } from '@/lib/db';
import { docDir, ensureDir, removeFile, uniqueFile } from '@/lib/fs';
import { getClient } from './client';

/** Immich reports checksums as base64 SHA-1; we store hex. */
export function hexToBase64(hex: string): string {
  const bytes = hex.match(/../g)?.map((h) => parseInt(h, 16)) ?? [];
  return btoa(String.fromCharCode(...bytes));
}

export const base64ToHex = (b64: string) => [...atob(b64)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');

const pinned = new Map<string, number>(); // counted: the editor and saveEdit can pin the same photo
/** Marks an original as in use (editor, export) so offload keeps it. Unpin in a finally/cleanup. */
export const pin = (id: string) => void pinned.set(id, (pinned.get(id) ?? 0) + 1);
export const unpin = (id: string) => void ((pinned.get(id) ?? 0) > 1 ? pinned.set(id, pinned.get(id)! - 1) : pinned.delete(id));

/**
 * Deletes the local original only after proving Immich holds a byte-identical, non-trashed copy
 * and that the local file still matches its recorded hash. Throws (keeping the file) otherwise.
 */
export async function offloadOriginal(photoId: string): Promise<void> {
  const p = await getPhoto(photoId);
  if (!p) throw new Error('Photo not found');
  if (!p.localUri) return;
  if (pinned.has(photoId)) throw new Error('In use; keeping the local original');
  if (!p.immichAssetId) throw new Error('Not uploaded to Immich yet; keeping the local original');
  if (!p.sha1) throw new Error('No local checksum recorded; keeping the local original');

  const asset = await (await getClient()).getAsset(p.immichAssetId);
  if (asset.isTrashed) throw new Error('The Immich copy is in the trash; keeping the local original');
  if (asset.checksum !== hexToBase64(p.sha1)) throw new Error('Immich checksum does not match; keeping the local original');

  const file = new File(p.localUri);
  if (!file.exists) throw new Error('Local original is missing');
  if ((await file.digest('SHA-1')) !== p.sha1) throw new Error('Local file changed since import; keeping it');
  if (pinned.has(photoId)) throw new Error('In use; keeping the local original'); // pinned during the checks above

  file.delete();
  await patchPhoto(p.id, { localUri: null });
}

const GB = 1e9; // as iOS Settings counts

/**
 * Keeps local originals within the quota: while they use more, offloads uploaded ones oldest first (capture date).
 * Per-photo failures (pinned, checksum mismatch) are returned, not thrown, and that photo stays.
 */
export async function offloadEligible(): Promise<{ offloaded: number; errors: { photoId: string; error: string }[] }> {
  const result = { offloaded: 0, errors: [] as { photoId: string; error: string }[] };
  const { immich } = await getSettings();
  if (!immich.offloadOriginals) return result;
  const db = await getDb();
  const used = (await db.getFirstAsync<{ n: number }>('SELECT COALESCE(SUM(file_size), 0) AS n FROM photos WHERE local_uri IS NOT NULL'))?.n ?? 0;
  let over = used - immich.localQuotaGb * GB;
  if (over <= 0) return result;
  const rows = await db.getAllAsync<{ id: string; file_size: number }>(
    'SELECT id, file_size FROM photos WHERE immich_asset_id IS NOT NULL AND local_uri IS NOT NULL ORDER BY COALESCE(capture_date, created_at)',
  );
  for (const { id, file_size } of rows) {
    if (over <= 0) break;
    try {
      await offloadOriginal(id);
      over -= file_size;
      result.offloaded++;
    } catch (e) {
      result.errors.push({ photoId: id, error: String(e instanceof Error ? e.message : e) });
    }
  }
  return result;
}

/** Why an original could not be made available; the UI maps the code to a German reason. */
export type OriginalErrorCode = 'notFound' | 'unavailable' | 'immichFailed' | 'cameraFailed' | 'checksum';
export class OriginalError extends Error {
  constructor(readonly code: OriginalErrorCode, readonly reason?: unknown) {
    super(`Original unavailable (${code})${reason ? `: ${reason instanceof Error ? reason.message : String(reason)}` : ''}`);
    this.name = 'OriginalError';
  }
}

export type OriginalSource = 'immich' | 'camera';
export type OriginalSources = Record<OriginalSource, (p: Photo, onProgress?: (fraction: number) => void) => Promise<string>>;

/**
 * Order: the local file, then Immich, then the camera card. The first source that delivers wins; if all fail the last
 * error is thrown. `onSource` reports which source is being tried (for the loading state).
 */
export async function resolveOriginal(
  p: Photo,
  sources: OriginalSources,
  on: { onSource?: (s: OriginalSource) => void; onProgress?: (fraction: number) => void } = {},
): Promise<string> {
  if (p.localUri && new File(p.localUri).exists) return p.localUri;
  const order: OriginalSource[] = [...(p.immichAssetId && p.sha1 ? (['immich'] as const) : []), ...(p.cameraSeenAt !== null ? (['camera'] as const) : [])];
  if (!order.length) throw new OriginalError('unavailable');
  let last: OriginalError | undefined;
  for (const source of order) {
    on.onSource?.(source);
    try {
      return await sources[source](p, on.onProgress);
    } catch (e) {
      last = e instanceof OriginalError ? e : new OriginalError(source === 'immich' ? 'immichFailed' : 'cameraFailed', e);
    }
  }
  throw last;
}

async function fromImmich(p: Photo, onProgress?: (fraction: number) => void): Promise<string> {
  const dir = ensureDir(docDir('originals', p.sessionId));
  const tmp = new File(dir, `${p.id}.part`);
  removeFile(tmp.uri);
  onProgress?.(0); // the Immich client reports no byte progress; the UI shows an indeterminate state
  await (await getClient()).downloadOriginal(p.immichAssetId!, tmp);
  if ((await tmp.digest('SHA-1')) !== p.sha1) {
    removeFile(tmp.uri);
    throw new OriginalError('checksum');
  }
  const dest = uniqueFile(dir, p.fileName);
  await tmp.move(dest);
  await patchPhoto(p.id, { localUri: dest.uri });
  return dest.uri;
}

const defaultSources: OriginalSources = {
  immich: fromImmich,
  // lazy: the camera layer pulls in native modules the Immich code must not depend on
  camera: async (p, onProgress) => (await import('@/features/camera/originals')).fetchFromCamera(p, onProgress),
};

const inflight = new Map<string, Promise<string>>();

/** Returns a readable local URI for the original, fetching it from Immich or the camera if it is not on this device. Throws OriginalError. */
export function ensureOriginal(
  photoId: string,
  on?: { onSource?: (s: OriginalSource) => void; onProgress?: (fraction: number) => void },
  sources: OriginalSources = defaultSources,
): Promise<string> {
  let job = inflight.get(photoId);
  if (!job) {
    job = getPhoto(photoId)
      .then((p) => {
        if (!p) throw new OriginalError('notFound');
        return resolveOriginal(p, sources, on);
      })
      .finally(() => inflight.delete(photoId));
    inflight.set(photoId, job);
  }
  return job;
}
