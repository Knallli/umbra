import { isKnown, type Known } from '@/features/import/plan';
import type { AutoPull } from '@/features/settings/settings';
import type { CameraContent, CameraFile } from './contents';

export type PullPlan = {
  /** Shots with no library row yet: get a thumbnail row first, newest first. */
  previews: CameraContent[];
  /** Files whose original should come to the iPhone, newest first (only in the jpeg/raw modes). */
  originals: CameraFile[];
};

const wants = (mode: AutoPull['mode'], f: CameraFile) =>
  mode === 'raw+jpeg' || (mode === 'raw' ? f.kind === 'raw' : mode === 'jpeg' && f.kind !== 'raw');

/**
 * What an automatic pull does with the card's `contents`.
 * - `known`: files that already have a library row; `haveOriginal`: those whose original is on the iPhone or in Immich.
 * - `since`: shots created before it are not new (the previous pull's watermark, or the user's cut-off), so a photo deleted
 *   in Umbra does not come back. Files that already have a row are still upgraded to originals regardless of `since`.
 */
export function planAutoPull(contents: CameraContent[], known: Known, haveOriginal: Known, mode: AutoPull['mode'], since: number): PullPlan {
  if (mode === 'off') return { previews: [], originals: [] };
  const newestFirst = [...contents].sort((a, b) => b.createdUtc - a.createdUtc);
  const mtime = (f: CameraFile) => ({ name: f.name, size: f.size, mtime: f.modified });
  const isNew = (c: CameraContent) => c.createdUtc >= since && !c.files.some((f) => isKnown(known, mtime(f)));
  const previews = newestFirst.filter(isNew);
  const originals = newestFirst
    .filter((c) => isNew(c) || c.files.some((f) => isKnown(known, mtime(f))))
    .flatMap((c) => c.files.filter((f) => wants(mode, f) && !isKnown(haveOriginal, mtime(f))));
  return { previews, originals };
}
