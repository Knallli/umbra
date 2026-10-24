import { onProgress as onDownloadProgress } from 'camera-link';
import { File } from 'expo-file-system';
import * as Engine from 'image-engine';
import { enqueue, kickQueue } from '@/features/immich/queue';
import { SAME_FILE_WINDOW } from '@/features/import/plan';
import { patchPhoto } from '@/features/library/repo';
import { getSettings } from '@/features/settings/settings';
import type { Photo } from '@/lib/db';
import { docDir, ensureDir, removeFile, uniqueFile } from '@/lib/fs';
import { saveToPhotos } from '@/lib/photos';
import { listCatalog } from './catalog';
import type { CameraContent } from './contents';
import { connectedMode, withCamera } from './session';
import { wifiSource } from './wifi';

/** The photo's file is not on the card any more (deleted or card swapped). */
export class NotOnCardError extends Error {
  constructor(name: string) {
    super(`${name} is not on the camera card`);
    this.name = 'NotOnCardError';
  }
}

const THUMB = 400;
const PREVIEW = 2048;

/**
 * Downloads the original of a camera-only row over the open session and completes the row: local file, checksum,
 * sharp thumbnail/preview, then Photos and Immich like a normal import. `contents` is the card listing.
 */
export async function pullOriginal(p: Photo, contents: CameraContent[], onProgress?: (fraction: number) => void): Promise<string> {
  const settings = await getSettings();
  const { entries } = wifiSource(contents, { importRaw: true, mode: connectedMode() ?? settings.camera.mode });
  const entry = entries.find((e) => e.name === p.fileName && e.size === p.fileSize && Math.abs(e.mtime - p.fileMtime) <= SAME_FILE_WINDOW);
  if (!entry) throw new NotOnCardError(p.fileName);

  const dir = ensureDir(docDir('originals', p.sessionId));
  const copy = uniqueFile(dir, p.fileName);
  const sub = onProgress && onDownloadProgress((e) => e.total > 0 && onProgress(e.written / e.total));
  try {
    await entry.fetch(copy);
    if (copy.size !== p.fileSize) throw new Error(`Copy is ${copy.size} bytes, expected ${p.fileSize}`);
  } catch (e) {
    removeFile(copy.uri);
    throw e;
  } finally {
    sub?.remove();
  }

  const patch: Parameters<typeof patchPhoto>[1] = { localUri: copy.uri, sha1: await copy.digest('SHA-1') };
  if (!(p.kind === 'raw' && p.pairId)) {
    // a paired RAW keeps sharing its JPEG's thumbnail and preview
    const derived = ensureDir(docDir('derived'));
    const opts = { format: 'jpeg', quality: 0.85 } as const;
    patch.thumbUri = await Engine.render(copy.uri, null, { ...opts, maxDimension: THUMB, destUri: new File(derived, `${p.id}-thumb-full.jpg`).uri });
    patch.previewUri = await Engine.render(copy.uri, null, { ...opts, maxDimension: PREVIEW, destUri: new File(derived, `${p.id}-preview-full.jpg`).uri });
    const meta = await Engine.readMetadata(copy.uri);
    patch.width = meta.width;
    patch.height = meta.height;
  }
  await patchPhoto(p.id, patch);
  if (!p.pairId && patch.thumbUri) {
    removeFile(p.thumbUri); // the camera thumbnail it replaces (no pair sibling shares it)
    removeFile(p.previewUri);
  }

  if (settings.saveToPhotos && !(p.kind === 'raw' && p.pairId) && !p.photosAssetId) {
    await saveToPhotos(copy.uri, settings.photosAlbumName)
      .then((photosAssetId) => patchPhoto(p.id, { photosAssetId }))
      .catch(() => undefined); // secondary step; the original is safe on the iPhone
  }
  if (settings.immich.mode !== 'off' && !p.immichAssetId) {
    await enqueue(p.id, 'original');
    void kickQueue();
  }
  return copy.uri;
}

/** One-off fetch for the editor or export: connects (or reuses the open session), downloads, disconnects. */
export function fetchFromCamera(p: Photo, onProgress?: (fraction: number) => void): Promise<string> {
  return withCamera(async () => pullOriginal(p, await listCatalog(), onProgress));
}
