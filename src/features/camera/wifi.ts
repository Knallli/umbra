import type { File } from 'expo-file-system';
import { download } from 'camera-link';
import type { SourceEntry } from '@/features/import/plan';
import type { CameraContent } from './contents';
import { downloadChunkSize } from './ptp';

const SLOT = 1;

/** Import source for the camera card; pass a subset of `contents` to import only a selection. */
export function wifiSource(contents: CameraContent[], opts: { importRaw: boolean; model?: string; mode?: 'smartphone' | 'pcRemote' }) {
  const entries: SourceEntry[] = [];
  for (const c of contents) {
    for (const f of c.files) {
      if (!f.kind || (f.kind === 'raw' && !opts.importRaw)) continue;
      entries.push({
        name: f.name,
        size: f.size,
        mtime: f.modified,
        kind: f.kind,
        folder: f.folder,
        fetch: async (dest: File) => {
          await download(c.contentId, (SLOT << 24) | f.fileId, f.size, dest.uri, downloadChunkSize(opts.mode ?? 'pcRemote'));
        },
      });
    }
  }
  return { label: opts.model || 'camera', entries, fromCamera: true };
}
