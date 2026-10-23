import { Directory, File } from 'expo-file-system';
import type { PhotoKind } from '@/lib/db';
import type { Candidate, SourceEntry } from './plan';

export type ScanEntry = Candidate & { file: File };

const KINDS: Record<string, PhotoKind> = { arw: 'raw', jpg: 'jpeg', jpeg: 'jpeg', hif: 'heif', heif: 'heif', heic: 'heif' };
const SKIP_DIRS = new Set(['PRIVATE', 'AVF_INFO', 'THMBNL', 'MP_ROOT', 'THUMBNAILS']);
const MAX_DEPTH = 6;

export const kindOf = (name: string): PhotoKind | undefined => KINDS[name.slice(name.lastIndexOf('.') + 1).toLowerCase()];

/**
 * `dir` comes from `Directory.pickDirectoryAsync()`, which on iOS keeps the security-scoped access open
 * for the picked URL, so everything below it is readable.
 */
export function scanDirectory(dir: Directory, depth = 0): ScanEntry[] {
  const out: ScanEntry[] = [];
  for (const item of dir.list()) {
    const name = item.name;
    if (name.startsWith('.')) continue;
    if (item instanceof Directory) {
      if (depth < MAX_DEPTH && !SKIP_DIRS.has(name.toUpperCase())) out.push(...scanDirectory(item, depth + 1));
    } else {
      const kind = kindOf(name);
      if (kind) {
        out.push({ file: item, name, size: item.size, mtime: Math.round(item.lastModified ?? item.modificationTime ?? 0), kind, folder: dir.uri });
      }
    }
  }
  return out;
}

/** USB adapter: the picked card directory as an import source. */
export const usbSource = (dir: Directory): { label: string; entries: SourceEntry[] } => ({
  label: dir.name || 'card',
  entries: scanDirectory(dir).map((e) => ({ ...e, fetch: async (dest: File) => e.file.copy(dest) })),
});
