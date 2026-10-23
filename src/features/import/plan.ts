import type { File } from 'expo-file-system';
import type { PhotoKind } from '@/lib/db';

export type Candidate = { name: string; size: number; mtime: number; kind: PhotoKind; folder: string };

/** A file an import can pull from any source (USB card, camera over Wi-Fi). */
export type SourceEntry = Candidate & { fetch(dest: File): Promise<void> };

/** Name + size: FAT mtimes over USB and the camera's Wi-Fi timestamps never agree exactly (CONTRACTS §3). */
export const fileKey = (e: { name: string; size: number }) => `${e.name}|${e.size}`;

/** fileKey → mtimes (ms) of the photos already in the library. */
export type Known = Map<string, number[]>;

// Uncompressed ARWs all have the same size, so name+size alone would swallow a new DSC00001.ARW after the
// file number resets. Same file seen via USB vs Wi-Fi differs by at most the camera/phone time-zone gap.
export const SAME_FILE_WINDOW = 36 * 3600 * 1000;

export function isKnown(known: Known, e: { name: string; size: number; mtime: number }) {
  return (known.get(fileKey(e)) ?? []).some((m) => Math.abs(m - e.mtime) <= SAME_FILE_WINDOW);
}

const stem = (name: string) => name.slice(0, name.lastIndexOf('.')).toLowerCase();

/** Splits scanned files into new ones and already-known ones, and links RAW to its JPEG/HEIF sibling. */
export function planImport<T extends Candidate>(entries: T[], existing: Known) {
  const seen: Known = new Map([...existing].map(([k, v]) => [k, [...v]]));
  const toImport: T[] = [];
  const duplicates: T[] = [];
  for (const e of entries) {
    // also catches the same file reachable twice within one scan
    (isKnown(seen, e) ? duplicates : toImport).push(e);
    seen.set(fileKey(e), [...(seen.get(fileKey(e)) ?? []), e.mtime]);
  }

  const groups = new Map<string, T[]>();
  for (const e of toImport) {
    const k = `${e.folder}\n${stem(e.name)}`;
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const pairs: [raw: T, cover: T][] = [];
  for (const g of groups.values()) {
    const raw = g.find((e) => e.kind === 'raw');
    const cover = g.find((e) => e.kind === 'jpeg') ?? g.find((e) => e.kind === 'heif');
    if (raw && cover) pairs.push([raw, cover]);
  }
  return { toImport, duplicates, pairs };
}
