import { File } from 'expo-file-system';
import * as Engine from 'image-engine';
import { withoutImmichCopies } from '@/features/immich/known';
import { syncImmichLibrary } from '@/features/immich/library';
import { enqueue, kickQueue } from '@/features/immich/queue';
import { kickAnalysis } from '@/features/culling/queue';
import { createSession, finishSession, findPhotoByFile, insertPhoto, originalKeys, patchPhoto } from '@/features/library/repo';
import { getSettings } from '@/features/settings/settings';
import { newId, type Photo } from '@/lib/db';
import { docDir, ensureDir, removeFile, uniqueFile } from '@/lib/fs';
import { saveToPhotos } from '@/lib/photos';
import { adoptOriginal } from './adopt';
import { planImport, type SourceEntry } from './plan';

export type ImportSummary = {
  /** Session of the imported photos; the culling card reads its analysis from it. */
  sessionId: string | null;
  imported: number;
  duplicates: number;
  /** Skipped without download: Immich already has them. */
  inImmich: number;
  failed: { name: string; error: string }[];
  /** Imported fine, but a secondary step (Photos) failed. */
  warnings: { name: string; error: string }[];
};

export type ImportProgress = (done: number, total: number, currentName: string) => void;

const THUMB = 400;
const PREVIEW = 2048;

/**
 * Copies new files from the card into the app, builds thumbs/previews, records them, and queues backups.
 * The source is only ever read.
 */
export async function runImport(source: { label: string; entries: SourceEntry[]; fromCamera?: boolean }, onProgress?: ImportProgress, signal?: AbortSignal): Promise<ImportSummary> {
  const settings = await getSettings();
  const { entries, known } = settings.immich.mode !== 'off' ? await withoutImmichCopies(source.entries) : { entries: source.entries, known: 0 };
  const { toImport, duplicates, pairs } = planImport(entries, await originalKeys()) // camera-only thumbnail rows do not count: their original still has to come;
  const summary: ImportSummary = { sessionId: null, imported: 0, duplicates: duplicates.length, inImmich: known, failed: [], warnings: [] };
  if (!toImport.length) return summary;

  const coverOf = new Map(pairs.map(([raw, cover]) => [raw, cover]));
  const rawCovered = new Set(coverOf.keys());
  // covers first so the RAW can reuse the cover's thumb/preview
  const ordered = [...toImport].sort((a, b) => Number(rawCovered.has(a)) - Number(rawCovered.has(b)));

  const sessionId = await createSession(source.label);
  summary.sessionId = sessionId;
  const originals = ensureDir(docDir('originals', sessionId));
  const derived = ensureDir(docDir('derived'));
  const done = new Map<SourceEntry, Photo>();

  for (const [i, entry] of ordered.entries()) {
    if (signal?.aborted) break;
    onProgress?.(i, ordered.length, entry.name);
    const copy = uniqueFile(originals, entry.name);
    let inserted = false;
    try {
      await entry.fetch(copy);
      if (copy.size !== entry.size) throw new Error(`Copy is ${copy.size} bytes, expected ${entry.size}`);

      const preview = await findPhotoByFile(entry);
      if (preview && !preview.localUri && !preview.immichAssetId) {
        // a thumbnail row from the automatic pull stands for this file: complete it instead of adding a second row
        done.set(entry, await adoptOriginal(preview, copy));
        inserted = true;
        summary.imported++;
        continue;
      }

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
        immichAssetId: null, immichEditAssetId: null, sha1: await copy.digest('SHA-1'), cameraSeenAt: source.fromCamera ? Date.now() : null, createdAt: new Date().toISOString(),
      };
      await insertPhoto(photo);
      inserted = true;
      done.set(entry, photo);
      summary.imported++;
      if (cover) await patchPhoto(cover.id, { pairId: id });
      // Photos and Immich per photo, so uploads (and offload) run while the rest still copies.
      // A RAW with a JPEG sibling is skipped for Photos (the JPEG covers it).
      if (settings.saveToPhotos && !rawCovered.has(entry)) {
        try {
          await patchPhoto(id, { photosAssetId: await saveToPhotos(copy.uri, settings.photosAlbumName) });
        } catch (e) {
          summary.warnings.push({ name: entry.name, error: String(e instanceof Error ? e.message : e) });
        }
      }
      if (settings.immich.mode !== 'off') {
        await enqueue(id, 'original');
        void kickQueue();
      }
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

  await finishSession(sessionId, summary.imported);
  void kickAnalysis(); // culling runs in the background, the summary card follows its progress
  // files skipped as already in Immich show up from there; a camera RAW may pair with a JPEG that came from Immich
  void syncImmichLibrary().catch(() => undefined);
  onProgress?.(ordered.length, ordered.length, '');
  return summary;
}
