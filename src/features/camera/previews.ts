import { File } from 'expo-file-system';
import * as Engine from 'image-engine';
import { createSession, finishSession, insertPhoto } from '@/features/library/repo';
import { newId, type Photo } from '@/lib/db';
import { docDir, ensureDir } from '@/lib/fs';
import { CameraBusyError, type CameraContent } from './contents';
import { thumbnail } from './session';

/** Camera-local look of a UTC instant, as the library stores capture dates (no zone suffix). */
const localIso = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 19);

/**
 * Adds library rows for shots that are only on the card: the camera's own thumbnail serves as thumb and preview,
 * `local_uri` stays NULL and `camera_seen_at` is set. A RAW+JPEG shot becomes two paired rows.
 * Returns the contents it could not add; a busy camera aborts the whole pass.
 */
export async function insertCameraPreviews(
  contents: CameraContent[],
  { model, signal, onEach }: { model: string; signal?: AbortSignal; onEach?: (name: string) => void },
): Promise<{ added: number; failed: CameraContent[] }> {
  const failed: CameraContent[] = [];
  if (!contents.length) return { added: 0, failed };
  const sessionId = await createSession(model || 'camera');
  const derived = ensureDir(docDir('derived'));
  let added = 0;
  try {
    for (const c of contents) {
      if (signal?.aborted) break;
      const files = c.files.filter((f) => f.kind);
      onEach?.(files[0]?.name ?? '');
      try {
        const shown = files.find((f) => f.kind !== 'raw') ?? files[0];
        const dest = new File(derived, `cam-${c.contentId}-${shown.fileId}-${newId()}.jpg`);
        new File(await thumbnail(c, shown)).copy(dest);
        const meta = await Engine.readMetadata(dest.uri).catch(() => null);
        const ids = new Map(files.map((f) => [f, newId()]));
        const raw = files.find((f) => f.kind === 'raw');
        const cover = files.find((f) => f.kind !== 'raw');
        for (const f of files) {
          const sibling = raw && cover ? (f === raw ? ids.get(cover) : f === cover ? ids.get(raw) : undefined) : undefined;
          const photo: Photo = {
            id: ids.get(f)!, sessionId, fileName: f.name, fileSize: f.size, fileMtime: f.modified, kind: f.kind!,
            pairId: sibling ?? null,
            localUri: null, previewUri: dest.uri, thumbUri: dest.uri, width: meta?.width ?? 0, height: meta?.height ?? 0,
            captureDate: meta?.captureDate ?? localIso(c.createdUtc), metadata: null, rating: 0, flag: null, recipe: null,
            editedAt: null, editUri: null, photosAssetId: null, immichAssetId: null, immichEditAssetId: null, sha1: null,
            cameraSeenAt: Date.now(), createdAt: new Date().toISOString(),
          };
          await insertPhoto(photo);
          added++;
        }
      } catch (e) {
        if (e instanceof CameraBusyError) throw e;
        failed.push(c); // one bad thumbnail must not stop the rest
      }
    }
  } finally {
    await finishSession(sessionId, added);
  }
  return { added, failed };
}
