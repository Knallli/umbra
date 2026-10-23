import { runImport, type ImportProgress } from '@/features/import/run';
import { getSettings } from '@/features/settings/settings';
import type { CameraContent } from './contents';
import { connectedMode } from './session';
import { wifiSource } from './wifi';

/** Imports `contents` over the open camera session using the camera settings (RAW, model, mode). */
export async function importFromCamera(contents: CameraContent[], onProgress?: ImportProgress, signal?: AbortSignal) {
  const { camera } = await getSettings();
  return runImport(wifiSource(contents, { importRaw: camera.importRaw, model: camera.model, mode: connectedMode() ?? camera.mode }), onProgress, signal);
}
