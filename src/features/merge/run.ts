import { File } from 'expo-file-system';
import * as Engine from 'image-engine';
import type { MergeMode } from 'image-engine';
import { kickAnalysis } from '@/features/culling/queue';
import { pin, unpin, ensureOriginal } from '@/features/immich/offload';
import { enqueue, kickQueue } from '@/features/immich/queue';
import { createSession, finishSession, getPair, insertPhoto, patchPhoto } from '@/features/library/repo';
import { getSettings } from '@/features/settings/settings';
import { getDb, newId, type Photo } from '@/lib/db';
import { docDir, ensureDir, removeFile, uniqueFile } from '@/lib/fs';
import { saveToPhotos } from '@/lib/photos';
import de from '@/i18n/de';
import { byCapture, FRAMES, mergeBlock, type Frame } from './series';
import { saveEdit } from '@/features/export/export';
import { mergeRecipe, NEUTRAL_RECIPE } from '@/features/editor/recipe';

export type MergeProgress = { stage: 'fetch'; done: number; total: number } | { stage: 'merge'; fraction: number };

class Cancelled extends Error {}

/** A refused merge; the UI maps `code` to a German message. */
export class MergeError extends Error {
  constructor(readonly code: 'count' | 'notFound' | 'merged' | 'needsRaw') {
    super(code);
  }
}

const THUMB = 400;
const PREVIEW = 2048;

/**
 * Merges the originals of `ids` (HDR bracket or focus series) into one new library photo; the sources stay untouched.
 * Returns the new photo id, or null when `signal.cancelled` was set (nothing is stored then).
 */
export async function runMerge(ids: string[], mode: MergeMode, onProgress?: (p: MergeProgress) => void, signal?: { cancelled: boolean }): Promise<string | null> {
  const { min, max } = FRAMES[mode];
  if (ids.length < min || ids.length > max) throw new MergeError('count');

  // a RAW+JPEG pair is selected through its JPEG cover; the merge wants the RAW
  const sources = await Promise.all(ids.map(async (id) => {
    const pair = await getPair(id);
    if (!pair) throw new MergeError('notFound');
    return pair.raw ?? pair.cover;
  }));
  const refused = mergeBlock(sources.map((p) => ({ ...p, raw: p.kind === 'raw' })), mode);
  if (refused) throw new MergeError(refused);
  sources.forEach((p) => pin(p.id)); // keep the originals while they are read
  const sub = Engine.onMergeProgress((e) => onProgress?.({ stage: 'merge', fraction: e.fraction }));
  let sessionId: string | null = null;
  let out: File | null = null;
  let dir: ReturnType<typeof ensureDir> | null = null;
  const made: string[] = []; // derived files, removed again if the row is never inserted
  try {
    const uris: string[] = [];
    for (const [i, p] of sources.entries()) {
      if (signal?.cancelled) throw new Cancelled();
      onProgress?.({ stage: 'fetch', done: i, total: sources.length });
      uris.push(await ensureOriginal(p.id));
    }
    // rows imported before ADR 0014 lack exposure data and sub-seconds: read them from the files, which are local now
    const metas = await Promise.all(uris.map((u) => Engine.readMetadata(u)));
    const frames = byCapture(sources.map((p, i) => ({ p, uri: uris[i], captureDate: metas[i].captureDate ?? p.captureDate, width: metas[i].width, height: metas[i].height, metadata: metas[i] })));
    if (signal?.cancelled) throw new Cancelled();

    sessionId = await createSession(de.merge.sessionSource);
    dir = ensureDir(docDir('originals', sessionId));
    const stem = frames[0].p.fileName.replace(/\.[^.]*$/, '');
    out = uniqueFile(dir, `${stem}-${mode === 'hdr' ? 'HDR' : 'Stack'}.tiff`);
    onProgress?.({ stage: 'merge', fraction: 0 });
    let result: Engine.MergeResult;
    try {
      result = await Engine.mergePhotos(frames.map((f) => f.uri), mode, out.uri);
    } catch (e) {
      throw signal?.cancelled ? new Cancelled() : e;
    }
    if (signal?.cancelled) throw new Cancelled(); // cancelled while the last step ran: the native side already finished

    const meta = await Engine.readMetadata(result.uri);
    const id = newId();
    const derived = ensureDir(docDir('derived'));
    const opts = { format: 'jpeg', quality: 0.85 } as const;
    const thumbUri = await Engine.render(result.uri, null, { ...opts, maxDimension: THUMB, destUri: new File(derived, `${id}-thumb.jpg`).uri });
    made.push(thumbUri);
    const previewUri = await Engine.render(result.uri, null, { ...opts, maxDimension: PREVIEW, destUri: new File(derived, `${id}-preview.jpg`).uri });
    made.push(previewUri);
    if (signal?.cancelled) throw new Cancelled();
    const settings = await getSettings();
    const photo: Photo = {
      id, sessionId, fileName: out.name, fileSize: out.size, fileMtime: Date.now(), kind: 'jpeg', pairId: null, // 'jpeg' = any non-RAW file
      localUri: out.uri, previewUri, thumbUri, width: result.width, height: result.height, captureDate: meta.captureDate ?? frames[0].p.captureDate,
      metadata: meta, rating: 0, flag: null, recipe: null, editedAt: null, editUri: null, photosAssetId: null, immichAssetId: null,
      immichEditAssetId: null, sha1: await out.digest('SHA-1'), cameraSeenAt: null, createdAt: new Date().toISOString(),
      mergedFrom: ids, mergeMode: mode,
    };
    await insertPhoto(photo);
    const session = sessionId;
    sessionId = out = null; // the row owns the file now; nothing below may delete it
    try {
      await finishSession(session, 1);
    } catch {
      // only the session's photo count; the photo is in
    }
    if (settings.saveToPhotos) await saveToPhotos(photo.localUri!, settings.photosAlbumName).then((a) => patchPhoto(id, { photosAssetId: a })).catch(() => undefined);
    if (settings.immich.mode !== 'off') {
      await enqueue(id, 'original');
      void kickQueue();
    }
    void kickAnalysis();
    // The merge is scene-linear and looks flat: store Auto as its recipe (best effort, an untoned photo is fine)
    try {
      const { scene: _scene, ...patch } = await Engine.autoEnhance(photo.localUri!);
      await saveEdit(id, mergeRecipe(NEUTRAL_RECIPE, patch));
    } catch {
      // left untoned
    }
    return id;
  } catch (e) {
    if (out) removeFile(out.uri);
    if (sessionId) {
      made.forEach(removeFile);
      try {
        dir?.delete();
      } catch {
        // not empty or already gone
      }
      await (await getDb()).runAsync('DELETE FROM sessions WHERE id = ?', [sessionId]);
    }
    if (e instanceof Cancelled) return null;
    throw e;
  } finally {
    sub.remove();
    sources.forEach((p) => unpin(p.id));
  }
}

/** Frames for the merge sheet: fresh EXIF where the original is on the iPhone, else what the row stored (may lack exposure data). */
export async function loadFrames(ids: string[]): Promise<Frame[]> {
  return Promise.all(ids.map(async (id) => {
    const pair = await getPair(id);
    const p = pair ? (pair.raw ?? pair.cover) : null;
    if (!p) throw new MergeError('notFound');
    const metadata = p.localUri && new File(p.localUri).exists ? await Engine.readMetadata(p.localUri).catch(() => p.metadata) : p.metadata;
    return { captureDate: metadata?.captureDate ?? p.captureDate, width: p.width, height: p.height, metadata, raw: p.kind === 'raw', mergeMode: p.mergeMode ?? null };
  }));
}
