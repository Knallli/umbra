import { SAME_FILE_WINDOW as WINDOW, type SourceEntry } from '@/features/import/plan';
import { hiddenImmichIds } from '@/features/library/repo';
import { getClient } from './client';
import { CAMERA_MODEL } from './library';
import { skipReason } from './queue';

const TIMEOUT_MS = 10_000;

export type TakenAsset = { originalFileName: string; fileCreatedAt: string; exifInfo?: { fileSizeInByte?: number | null } };

/**
 * Entries Immich already holds: same file name (case-insensitive) and byte size, taken within the window.
 * Size matters: every Sony body names files DSC0xxxx, so a name alone could drop a photo Immich does not have.
 */
export function inImmich<T extends { name: string; size: number; mtime: number }>(entries: T[], assets: TakenAsset[]): Set<T> {
  const byKey = new Map<string, number[]>();
  for (const a of assets) {
    if (!a.exifInfo?.fileSizeInByte) continue; // unknown size: never treat as present
    const key = `${a.originalFileName.toLowerCase()}|${a.exifInfo.fileSizeInByte}`;
    byKey.set(key, [...(byKey.get(key) ?? []), Date.parse(a.fileCreatedAt)]);
  }
  return new Set(entries.filter((e) => (byKey.get(`${e.name.toLowerCase()}|${e.size}`) ?? []).some((t) => Math.abs(t - e.mtime) <= WINDOW)));
}

/** Drops what Immich already has, so it is never downloaded. Any failure (offline, camera Wi-Fi) keeps all entries. */
export async function withoutImmichCopies(entries: SourceEntry[]): Promise<{ entries: SourceEntry[]; known: number }> {
  if (!entries.length || (await skipReason())) return { entries, known: 0 }; // offline/cellular: downloading everything is the safe side
  const times = entries.map((e) => e.mtime);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const assets = await (await getClient()).search(
      { model: CAMERA_MODEL, withExif: true, takenAfter: new Date(Math.min(...times) - WINDOW).toISOString(), takenBefore: new Date(Math.max(...times) + WINDOW).toISOString() },
      controller.signal,
    );
    const hidden = await hiddenImmichIds(); // deleted in Umbra: re-importing must bring it back
    const known = inImmich(entries, assets.filter((a) => !a.isTrashed && !hidden.has(a.id)));
    return { entries: entries.filter((e) => !known.has(e)), known: known.size };
  } catch (e) {
    console.warn('Immich pre-check skipped', e);
    return { entries, known: 0 };
  } finally {
    clearTimeout(timer);
  }
}
