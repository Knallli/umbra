import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Engine from 'image-engine';
import { applyPreset, isNeutral, mergeRecipe, NEUTRAL_RECIPE, type Recipe } from '@/features/editor/recipe';
import { syncRecipe, type EditClip, type SyncGroup } from '@/features/editor/sync';
import { ensureOriginal, pin, unpin } from '@/features/immich/offload';
import { enqueue, kickQueue } from '@/features/immich/queue';
import { getPair, getPhoto, getPreset, patchPhoto, saveRecipe } from '@/features/library/repo';
import { getSettings } from '@/features/settings/settings';
import { docDir, ensureDir, removeFile } from '@/lib/fs';
import { saveToPhotos } from '@/lib/photos';

export type ExportOptions = {
  format: 'jpeg' | 'heif';
  quality: number;
  /** Also include the RAW original of photos that have one. */
  includeRaw: boolean;
  /** Save into the Photos album as well as returning the files. Default true. */
  toPhotos?: boolean;
};
export type ExportResult = { photoId: string; uris: string[] };
const msg = (e: unknown) => String(e instanceof Error ? e.message : e);

/** Renders each photo (RAW source when present) at full resolution with its recipe. Files are in the cache dir. */
export async function exportPhotos(ids: string[], opts: ExportOptions) {
  const settings = await getSettings();
  const results: ExportResult[] = [];
  const failed: { photoId: string; error: string }[] = [];
  for (const id of ids) {
    const pinnedIds: string[] = [];
    try {
      const pair = await getPair(id);
      if (!pair) throw new Error('Photo not found');
      const source = pair.raw ?? pair.cover;
      for (const p of new Set([source.id, pair.raw?.id].filter((x): x is string => !!x))) {
        pin(p);
        pinnedIds.push(p);
      }
      const rendered = await Engine.render(await ensureOriginal(source.id), pair.cover.recipe, { format: opts.format, quality: opts.quality, hdr: settings.exportHdr });
      const uris = [rendered];
      if (opts.includeRaw && pair.raw) uris.push(await ensureOriginal(pair.raw.id));
      if (opts.toPhotos !== false) {
        for (const uri of uris) await saveToPhotos(uri, settings.photosAlbumName);
        removeFile(rendered); // Photos has its own copy; don't leave full-res renders in the cache
        uris.shift();
      }
      results.push({ photoId: id, uris });
    } catch (e) {
      failed.push({ photoId: id, error: msg(e) });
    } finally {
      pinnedIds.forEach(unpin);
    }
  }
  return { results, failed };
}

/** Shares the edit if there is one, else the original (or the preview for RAW-only photos that have a real one). */
export async function sharePhoto(id: string) {
  const p = await getPhoto(id);
  if (!p) throw new Error('Photo not found');
  const cameraOnly = !p.localUri && !p.immichAssetId; // its preview is the camera's tiny thumbnail
  const uri = p.editUri ?? (p.kind === 'raw' && !cameraOnly ? p.previewUri : await ensureOriginal(p.id));
  await Sharing.shareAsync(uri);
}

/**
 * Persists the recipe, renders the full-res edit, refreshes thumb/preview, and fans out to Photos / Immich.
 * A neutral recipe clears the edit. New file names each time so image caches don't serve stale pixels.
 */
export async function saveEdit(photoId: string, recipe: Recipe): Promise<{ editUri: string | null }> {
  const pair = await getPair(photoId);
  if (!pair) throw new Error('Photo not found');
  const ids = [...new Set([pair.cover.id, pair.raw?.id].filter((x): x is string => !!x))];
  ids.forEach(pin);
  try {
    return await saveEditPinned(photoId, pair, recipe);
  } finally {
    ids.forEach(unpin);
  }
}

async function saveEditPinned(photoId: string, pair: NonNullable<Awaited<ReturnType<typeof getPair>>>, recipe: Recipe): Promise<{ editUri: string | null }> {
  const { cover, raw } = pair;
  const settings = await getSettings();
  const neutral = isNeutral(recipe);
  const stamp = Date.now().toString(36);
  const stem = cover.fileName.replace(/\.[^.]+$/, '');
  const ext = settings.exportFormat === 'heif' ? 'heic' : 'jpg';

  let editUri: string | null = null;
  let derivedFrom: string;
  if (neutral) {
    derivedFrom = await ensureOriginal(cover.id);
  } else {
    const src = await ensureOriginal((raw ?? cover).id);
    editUri = await Engine.render(src, recipe, {
      format: settings.exportFormat,
      quality: settings.exportQuality,
      hdr: settings.exportHdr,
      destUri: new File(ensureDir(docDir('derived', 'edits')), `${stem}-edit-${stamp}.${ext}`).uri,
    });
    derivedFrom = editUri; // already has crop/straighten applied
  }
  const derived = ensureDir(docDir('derived'));
  const jpeg = { format: 'jpeg', quality: 0.85 } as const;
  const thumbUri = await Engine.render(derivedFrom, null, { ...jpeg, maxDimension: 400, destUri: new File(derived, `${cover.id}-thumb-${stamp}.jpg`).uri });
  const previewUri = await Engine.render(derivedFrom, null, { ...jpeg, maxDimension: 2048, destUri: new File(derived, `${cover.id}-preview-${stamp}.jpg`).uri });

  await saveRecipe(photoId, recipe, editUri);
  for (const p of raw && raw.id !== cover.id ? [cover, raw] : [cover]) await patchPhoto(p.id, { thumbUri, previewUri });
  new Set([cover.editUri, cover.thumbUri, cover.previewUri]).forEach(removeFile);

  if (editUri) {
    if (settings.saveToPhotos) await saveToPhotos(editUri, settings.photosAlbumName).catch(() => undefined);
    if (settings.immich.mode !== 'off') {
      await enqueue(cover.id, 'edit');
      void kickQueue();
    }
  }
  return { editUri };
}

/** Applies a preset (everything but crop) to each photo and saves the edit. Sequential; failures are collected. */
export async function applyPresetToMany(ids: string[], presetId: string) {
  const preset = await getPreset(presetId);
  if (!preset) throw new Error('Preset not found');
  const failed: { photoId: string; error: string }[] = [];
  for (const id of ids) {
    try {
      const p = await getPhoto(id);
      if (!p) throw new Error('Photo not found');
      await saveEdit(id, applyPreset(p.recipe ?? NEUTRAL_RECIPE, preset.recipe));
    } catch (e) {
      failed.push({ photoId: id, error: msg(e) });
    }
  }
  return { failed };
}

/**
 * Pastes a copied edit (ADR 0013) onto each photo and saves it. Sequential; `signal.cancelled` stops before the next photo.
 * With `remeter`, every target is metered with autoEnhance first. Failures are collected per photo.
 */
export async function applyEditToMany(
  ids: string[], clip: EditClip, groups: SyncGroup[], remeter: boolean,
  opts: { onProgress?: (done: number) => void; signal?: { cancelled: boolean } } = {},
) {
  const failed: { photoId: string; error: string }[] = [];
  let done = 0;
  for (const [i, id] of ids.entries()) {
    if (opts.signal?.cancelled) break;
    try {
      const p = await getPhoto(id);
      const pair = await getPair(id);
      if (!p || !pair) throw new Error('Photo not found');
      let targetAuto = NEUTRAL_RECIPE;
      if (remeter) {
        const { scene, ...patch } = await Engine.autoEnhance(await ensureOriginal((pair.raw ?? pair.cover).id)); // scene is not a recipe field
        targetAuto = mergeRecipe(NEUTRAL_RECIPE, patch);
      }
      await saveEdit(id, syncRecipe(clip.recipe, clip.auto, p.recipe ?? NEUTRAL_RECIPE, targetAuto, groups, remeter));
      done++;
    } catch (e) {
      failed.push({ photoId: id, error: msg(e) });
    }
    opts.onProgress?.(i + 1);
  }
  return { done, failed, cancelled: !!opts.signal?.cancelled };
}
