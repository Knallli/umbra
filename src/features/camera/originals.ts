import { onProgress as onDownloadProgress } from 'camera-link';
import { File } from 'expo-file-system';
import { SAME_FILE_WINDOW } from '@/features/import/plan';
import { adoptOriginal } from '@/features/import/adopt';
import { getPhoto } from '@/features/library/repo';
import { getSettings } from '@/features/settings/settings';
import type { Photo } from '@/lib/db';
import { docDir, ensureDir, removeFile, uniqueFile } from '@/lib/fs';
import { listCatalog } from './catalog';
import type { CameraContent } from './contents';
import { stopAutoPull } from './pullState';
import { connectedMode, withCamera } from './session';
import { wifiSource } from './wifi';

/** The photo's file is not on the card any more (deleted or card swapped). */
export class NotOnCardError extends Error {
  constructor(name: string) {
    super(`${name} is not on the camera card`);
    this.name = 'NotOnCardError';
  }
}

/**
 * Downloads the original of a camera-only row over the open session and completes the row (`adoptOriginal`).
 * `contents` is the card listing. Re-reads the row first: a pass that ran meanwhile may have pulled it already.
 */
export async function pullOriginal(row: Photo, contents: CameraContent[], onProgress?: (fraction: number) => void): Promise<string> {
  const p = (await getPhoto(row.id)) ?? row;
  if (p.localUri && new File(p.localUri).exists) return p.localUri;
  const settings = await getSettings();
  const { entries } = wifiSource(contents, { importRaw: true, mode: connectedMode() ?? settings.camera.mode });
  const entry = entries.find((e) => e.name === p.fileName && e.size === p.fileSize && Math.abs(e.mtime - p.fileMtime) <= SAME_FILE_WINDOW);
  if (!entry) throw new NotOnCardError(p.fileName);

  const copy = uniqueFile(ensureDir(docDir('originals', p.sessionId)), p.fileName);
  const sub = onProgress && onDownloadProgress((e) => e.total > 0 && onProgress(e.written / e.total));
  try {
    await entry.fetch(copy);
    if (copy.size !== p.fileSize) throw new Error(`Copy is ${copy.size} bytes, expected ${p.fileSize}`);
    return (await adoptOriginal(p, copy)).localUri!;
  } catch (e) {
    removeFile(copy.uri); // adoptOriginal only throws before the row points at the copy
    throw e;
  } finally {
    sub?.remove();
  }
}

/** One-off fetch for the editor or export: preempts a running auto-pull, connects (or reuses the open session), downloads, disconnects. */
export async function fetchFromCamera(p: Photo, onProgress?: (fraction: number) => void): Promise<string> {
  await stopAutoPull(); // a pass may run for minutes; the user is waiting now
  return withCamera(async () => pullOriginal(p, await listCatalog(), onProgress));
}
