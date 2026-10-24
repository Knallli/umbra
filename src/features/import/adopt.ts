import { File } from 'expo-file-system';
import * as Engine from 'image-engine';
import { enqueue, kickQueue } from '@/features/immich/queue';
import { getPhoto, patchPhoto } from '@/features/library/repo';
import { getSettings } from '@/features/settings/settings';
import type { Photo } from '@/lib/db';
import { docDir, ensureDir, removeFile } from '@/lib/fs';
import { saveToPhotos } from '@/lib/photos';

const THUMB = 400;
const PREVIEW = 2048;

/**
 * Completes a camera-only row (thumbnail only, `local_uri` NULL) with the original just copied to `copy`.
 * Throws, leaving the row untouched, when the file does not decode (the caller deletes the copy). Once the row
 * points at the copy, every later step is best effort: the original is safe on the iPhone.
 */
export async function adoptOriginal(p: Photo, copy: File): Promise<Photo> {
  const settings = await getSettings();
  const meta = await Engine.readMetadata(copy.uri); // integrity: a truncated or corrupt download must not become the original
  const sha1 = await copy.digest('SHA-1');
  await patchPhoto(p.id, { localUri: copy.uri, sha1 });
  const shared = p.kind === 'raw' && !!p.pairId; // a paired RAW keeps sharing its JPEG's thumbnail and preview
  try {
    const patch: Parameters<typeof patchPhoto>[1] = { width: meta.width, height: meta.height };
    if (!shared) {
      const derived = ensureDir(docDir('derived'));
      const opts = { format: 'jpeg', quality: 0.85 } as const;
      patch.thumbUri = await Engine.render(copy.uri, null, { ...opts, maxDimension: THUMB, destUri: new File(derived, `${p.id}-thumb-full.jpg`).uri });
      patch.previewUri = await Engine.render(copy.uri, null, { ...opts, maxDimension: PREVIEW, destUri: new File(derived, `${p.id}-preview-full.jpg`).uri });
    }
    await patchPhoto(p.id, patch);
    if (patch.thumbUri && !p.pairId) {
      removeFile(p.thumbUri); // the camera thumbnail it replaces (no pair sibling shares it)
      removeFile(p.previewUri);
    }
  } catch {
    // keep the camera thumbnail; the sharp one is not worth losing the original over
  }
  try {
    if (settings.saveToPhotos && !shared && !p.photosAssetId) await patchPhoto(p.id, { photosAssetId: await saveToPhotos(copy.uri, settings.photosAlbumName) });
  } catch {
    // secondary step
  }
  try {
    if (settings.immich.mode !== 'off' && !p.immichAssetId) {
      await enqueue(p.id, 'original');
      void kickQueue();
    }
    return (await getPhoto(p.id)) ?? { ...p, localUri: copy.uri };
  } catch {
    return { ...p, localUri: copy.uri };
  }
}
