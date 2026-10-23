import { Directory, File } from 'expo-file-system';
import * as Engine from 'image-engine';
import { enqueue, kickQueue } from '@/features/immich/queue';
import { createSession, existingKeys, finishSession, insertPhoto, patchPhoto } from '@/features/library/repo';
import { getSettings } from '@/features/settings/settings';
import { newId, type Photo } from '@/lib/db';
import { docDir, ensureDir, removeFile, uniqueFile } from '@/lib/fs';
import { saveToPhotos } from '@/lib/photos';
import { planImport } from './plan';
import { scanDirectory, type ScanEntry } from './scan';

export type ImportSummary = {
  imported: number;
  duplicates: number;
  failed: { name: string; error: string }[];
  /** Imported fine, but a secondary step (Photos) failed. */
  warnings: { name: string; error: string }[];
};

export type ImportProgress = (done: number, total: number, currentName: string) => void;

const THUMB = 400;
const PREVIEW = 2048;

/**
 * Copies new files from the card into the app, builds thumbs/previews, records them, and queues backups.
 * The source directory is only ever read.
 */
export async function runImport(dir: Directory, onProgress?: ImportProgress, signal?: AbortSignal): Promise<ImportSummary> {
  const settings = await getSettings();
  const { toImport, duplicates, pairs } = planImport(scanDirectory(dir), await existingKeys());
  const summary: ImportSummary = { imported: 0, duplicates: duplicates.length, failed: [], warnings: [] };
  if (!toImport.length) return summary;

  const coverOf = new Map(pairs.map(([raw, cover]) => [raw, cover]));
  const rawCovered = new Set(coverOf.keys());
  // covers first so the RAW can reuse the cover's thumb/preview
  const ordered = [...toImport].sort((a, b) => Number(rawCovered.has(a)) - Number(rawCovered.has(b)));

  const sessionId = await createSession(dir.name || 'card');
  const originals = ensureDir(docDir('originals', sessionId));
  const derived = ensureDir(docDir('derived'));
  const done = new Map<ScanEntry, Photo>();

  for (const [i, entry] of ordered.entries()) {
    if (signal?.aborted) break;
    onProgress?.(i, ordered.length, entry.name);
    const copy = uniqueFile(originals, entry.name);
    let inserted = false;
    try {
      await entry.file.copy(copy);
      if (copy.size !== entry.size) throw new Error(`Copy is ${copy.size} bytes, expected ${entry.size}`);

      const id = newId();
      const cover = coverOf.get(entry) && done.get(coverOf.get(entry)!);
      const meta = await Engine.readMetadata(copy.uri);
      let thumbUri = cover?.thumbUri;
      let previewUri = cover?.previewUri;
      if (!thumbUri || !previewUri) {
        const opts = { format: 'jpeg', quality: 0.85 } as const;
        thumbUri = await Engine.render(copy.uri, null, { ...opts, maxDimension: THUMB, destUri: new File(derived, `${id}-thumb.jpg`).uri });
        previewUri = await Engine.render(copy.uri, null, { ...opts, maxDimension: PREVIEW, destUri: new File(derived, `${id}-preview.jpg`).uri });
      }
      const photo: Photo = {
        id, sessionId, fileName: entry.name, fileSize: entry.size, fileMtime: entry.mtime, kind: entry.kind, pairId: cover?.id ?? null,
        localUri: copy.uri, previewUri, thumbUri, width: meta.width, height: meta.height, captureDate: meta.captureDate ?? null,
        metadata: meta, rating: 0, flag: null, recipe: null, editedAt: null, editUri: null, photosAssetId: null,
        immichAssetId: null, immichEditAssetId: null, sha1: await copy.digest('SHA-1'), createdAt: new Date().toISOString(),
      };
      await insertPhoto(photo);
      inserted = true;
      done.set(entry, photo);
      summary.imported++;
      if (cover) await patchPhoto(cover.id, { pairId: id });
    } catch (e) {
      const error = String(e instanceof Error ? e.message : e);
      if (inserted) {
        summary.warnings.push({ name: entry.name, error }); // the row owns the copy now; keep it
      } else {
        removeFile(copy.uri); // the card copy is untouched; a retry re-imports it
        summary.failed.push({ name: entry.name, error });
      }
    }
  }

  // Photos + Immich after the files are safe. A RAW with a JPEG sibling is skipped for Photos (the JPEG covers it).
  for (const [entry, photo] of done) {
    if (settings.saveToPhotos && !rawCovered.has(entry)) {
      try {
        await patchPhoto(photo.id, { photosAssetId: await saveToPhotos(photo.localUri!, settings.photosAlbumName) });
      } catch (e) {
        summary.warnings.push({ name: entry.name, error: String(e instanceof Error ? e.message : e) });
      }
    }
    if (settings.immich.mode !== 'off') await enqueue(photo.id, 'original');
  }

  await finishSession(sessionId, summary.imported);
  onProgress?.(ordered.length, ordered.length, '');
  void kickQueue();
  return summary;
}
