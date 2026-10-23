import type { PhotoKind } from '@/lib/db';

export type Candidate = { name: string; size: number; mtime: number; kind: PhotoKind; folder: string };

export const fileKey = (e: { name: string; size: number; mtime: number }) => `${e.name}|${e.size}|${e.mtime}`;

const stem = (name: string) => name.slice(0, name.lastIndexOf('.')).toLowerCase();

/** Splits scanned files into new ones and already-known ones, and links RAW to its JPEG/HEIF sibling. */
export function planImport<T extends Candidate>(entries: T[], existing: Iterable<string>) {
  const seen = new Set(existing);
  const toImport: T[] = [];
  const duplicates: T[] = [];
  for (const e of entries) {
    const key = fileKey(e);
    // also catches the same file reachable twice within one scan
    (seen.has(key) ? duplicates : toImport).push(e);
    seen.add(key);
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
