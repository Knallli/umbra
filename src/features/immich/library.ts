import { File } from 'expo-file-system';
import { isKnown } from '@/features/import/plan';
import { kindOf } from '@/features/import/scan';
import { cameraOnlyKeys, createSession, dropImmichDuplicates, existingKeys, findPhotoByFile, finishSession, getPhoto, hiddenImmichIds, insertPhoto, knownImmichIds, pairOrphans, patchPhoto } from '@/features/library/repo';
import { bumpLibrary } from '@/features/library/store';
import { getSettings } from '@/features/settings/settings';
import { newId, type Photo } from '@/lib/db';
import { docDir, ensureDir, removeFile } from '@/lib/fs';
import { getClient, type ImmichSearchAsset } from './client';
import { base64ToHex } from './offload';
import { skipReason } from './queue';

export const CAMERA_MODEL = 'ILCE-6700';

/** Edits Umbra uploads (export.ts names them `<stem>-edit-<stamp>.<ext>`); older ones would come back as photos. */
const UMBRA_EDIT = /-edit-[a-z0-9]+\.[a-z0-9]+$/i;

/** A library row for an Immich-only asset; null for anything Umbra cannot show (videos, unknown formats). */
export function assetToPhoto(a: ImmichSearchAsset, sessionId: string, thumbUri: string): Photo | null {
  const kind = kindOf(a.originalFileName);
  if (a.type !== 'IMAGE' || !kind) return null;
  const x = a.exifInfo ?? {};
  const captureDate = a.localDateTime.replace(/Z$/, ''); // camera-local wall time, like EXIF without offset
  const width = x.exifImageWidth ?? a.width ?? 0;
  const height = x.exifImageHeight ?? a.height ?? 0;
  return {
    id: newId(), sessionId, fileName: a.originalFileName, fileSize: x.fileSizeInByte ?? 0, fileMtime: Date.parse(a.fileModifiedAt), kind, pairId: null,
    localUri: null, previewUri: thumbUri, thumbUri, width, height, captureDate,
    metadata: {
      width, height, captureDate, make: x.make ?? undefined, model: x.model ?? undefined, lens: x.lensModel ?? undefined, iso: x.iso ?? undefined,
      aperture: x.fNumber ?? undefined, shutter: x.exposureTime ?? undefined, focalLength: x.focalLength ?? undefined,
      latitude: x.latitude ?? undefined, longitude: x.longitude ?? undefined,
    },
    rating: Math.max(0, x.rating ?? 0), flag: null, recipe: null, editedAt: null, editUri: null, photosAssetId: null,
    immichAssetId: a.id, immichEditAssetId: null, sha1: base64ToHex(a.checksum), cameraSeenAt: null, createdAt: new Date().toISOString(),
  };
}

let running: ReturnType<typeof sync> | null = null;

/** Adds the camera's Immich photos Umbra does not have yet (thumbnail only). Single-flight. */
export function syncImmichLibrary() {
  running ??= sync().finally(() => (running = null));
  return running;
}

async function sync(): Promise<{ added: number; skipped?: 'noUrl' | NonNullable<Awaited<ReturnType<typeof skipReason>>> }> {
  const { immich } = await getSettings();
  const skipped = immich.url ? await skipReason() : 'noUrl';
  if (skipped) return { added: 0, skipped };
  await dropImmichDuplicates();
  const client = await getClient();
  const assets = await client.search({ model: CAMERA_MODEL, withExif: true });
  const [ids, hidden, keys, previews] = await Promise.all([knownImmichIds(), hiddenImmichIds(), existingKeys(), cameraOnlyKeys()]);
  const candidates = assets.filter((a) => !a.isTrashed && !ids.has(a.id) && !hidden.has(a.id) && !UMBRA_EDIT.test(a.originalFileName));
  const keyOf = (a: (typeof assets)[number]) => ({ name: a.originalFileName, size: a.exifInfo?.fileSizeInByte ?? 0, mtime: Date.parse(a.fileModifiedAt) });
  // a thumbnail-only camera row whose file Immich has: link it, so the original survives a formatted card
  for (const a of candidates.filter((x) => isKnown(previews, keyOf(x)))) {
    const row = await findPhotoByFile(keyOf(a));
    if (row && !row.localUri && !row.immichAssetId) await patchPhoto(row.id, { immichAssetId: a.id, sha1: row.sha1 ?? base64ToHex(a.checksum) });
  }
  const fresh = candidates.filter((a) => !isKnown(keys, keyOf(a)));
  if (!fresh.length) {
    await pairOrphans();
    return { added: 0 };
  }

  const sessionId = await createSession('immich');
  const derived = ensureDir(docDir('derived'));
  let added = 0;
  for (const a of fresh) {
    const thumb = new File(derived, `${a.id}-thumb`);
    try {
      const photo = assetToPhoto(a, sessionId, thumb.uri);
      if (!photo) continue;
      await client.downloadThumbnail(a.id, 'thumbnail', thumb);
      await insertPhoto(photo);
      if (++added % 50 === 0) bumpLibrary();
    } catch (e) {
      removeFile(thumb.uri); // the next sync retries it
      console.warn(`Immich sync skipped ${a.originalFileName}`, e);
    }
  }
  await finishSession(sessionId, added);
  await pairOrphans();
  return { added };
}

/** Swaps the small thumbnail preview of an Immich-only photo for Immich's full preview. */
export async function ensurePreview(photoId: string): Promise<void> {
  const p = await getPhoto(photoId);
  if (!p?.immichAssetId || p.localUri || p.previewUri !== p.thumbUri) return;
  const dest = new File(ensureDir(docDir('derived')), `${p.immichAssetId}-preview`);
  removeFile(dest.uri);
  await (await getClient()).downloadThumbnail(p.immichAssetId, 'preview', dest);
  await patchPhoto(p.id, { previewUri: dest.uri });
  bumpLibrary();
}
