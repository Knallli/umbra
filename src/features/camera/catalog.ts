import { markCameraSeen } from '@/features/library/repo';
import { listContents, type CameraContent } from './contents';

/** `listContents` plus bookkeeping: rows whose file is on the card get `camera_seen_at`, rows whose file is gone lose it. */
export async function listCatalog(): Promise<CameraContent[]> {
  const contents = await listContents();
  await markCameraSeen(contents.flatMap((c) => c.files.map((f) => ({ name: f.name, size: f.size, mtime: f.modified }))), Date.now());
  return contents;
}
