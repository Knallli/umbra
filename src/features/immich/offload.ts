import { File } from 'expo-file-system';
import { getPhoto, patchPhoto } from '@/features/library/repo';
import { getSettings } from '@/features/settings/settings';
import { getDb } from '@/lib/db';
import { docDir, ensureDir, removeFile, uniqueFile } from '@/lib/fs';
import { getClient } from './client';

/** Immich reports checksums as base64 SHA-1; we store hex. */
export function hexToBase64(hex: string): string {
  const bytes = hex.match(/../g)?.map((h) => parseInt(h, 16)) ?? [];
  return btoa(String.fromCharCode(...bytes));
}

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

  file.delete();
  await patchPhoto(p.id, { localUri: null });
}

/** Offloads every uploaded original when the setting is on. Per-photo failures are returned, not thrown. */
export async function offloadEligible(): Promise<{ offloaded: number; errors: { photoId: string; error: string }[] }> {
  const result = { offloaded: 0, errors: [] as { photoId: string; error: string }[] };
  if (!(await getSettings()).immich.offloadOriginals) return result;
  const rows = await (await getDb()).getAllAsync<{ id: string }>(
    'SELECT id FROM photos WHERE immich_asset_id IS NOT NULL AND local_uri IS NOT NULL',
  );
  for (const { id } of rows) {
    try {
      await offloadOriginal(id);
      result.offloaded++;
    } catch (e) {
      result.errors.push({ photoId: id, error: String(e instanceof Error ? e.message : e) });
    }
  }
  return result;
}

const inflight = new Map<string, Promise<string>>();

/** Returns a readable local URI for the original, downloading it back from Immich if it was offloaded. */
export function ensureOriginal(photoId: string): Promise<string> {
  let job = inflight.get(photoId);
  if (!job) {
    job = rehydrate(photoId).finally(() => inflight.delete(photoId));
    inflight.set(photoId, job);
  }
  return job;
}

async function rehydrate(photoId: string): Promise<string> {
  const p = await getPhoto(photoId);
  if (!p) throw new Error('Photo not found');
  if (p.localUri && new File(p.localUri).exists) return p.localUri;
  if (!p.immichAssetId || !p.sha1) throw new Error('Original is not on this device and not backed up to Immich');

  const dir = ensureDir(docDir('originals', p.sessionId));
  const tmp = new File(dir, `${p.id}.part`);
  removeFile(tmp.uri);
  await (await getClient()).downloadOriginal(p.immichAssetId, tmp);
  if ((await tmp.digest('SHA-1')) !== p.sha1) {
    removeFile(tmp.uri);
    throw new Error('Downloaded original failed checksum verification');
  }
  const dest = uniqueFile(dir, p.fileName);
  await tmp.move(dest);
  await patchPhoto(p.id, { localUri: dest.uri });
  return dest.uri;
}
