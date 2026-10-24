import { bleWatch, disconnect, onBle } from 'camera-link';
import Storage from 'expo-sqlite/kv-store';
import { AppState } from 'react-native';
import { existingKeys, findPhotoByFile, originalKeys } from '@/features/library/repo';
import { getSettings, type AutoPull } from '@/features/settings/settings';
import { listCatalog } from './catalog';
import { cameraErrorMessage, isCameraSetUp } from './errors';
import { NotOnCardError, pullOriginal } from './originals';
import { insertCameraPreviews } from './previews';
import { IDLE, currentPass, setCurrentPass, useAutoPull } from './pullState';
import { planAutoPull } from './pullPlan';
import { closeCamera, connectedMode, withCamera } from './session';

export { cancelAutoPull, stopAutoPull, useAutoPull } from './pullState';

/** Shots created before this are not new: set after every complete pass so a photo deleted in Umbra does not come back. */
const WATERMARK = 'camera.pullWatermark';
const COOLDOWN_MS = { open: 2 * 60_000, ble: 20_000 };
const lastAttempt = { open: 0, ble: 0 };

/**
 * Pulls what the camera has that Umbra does not: thumbnail rows first (newest first), then, in the jpeg/raw modes,
 * the originals. Resumable: whatever has a row or an original is skipped next time. Never joins the camera Wi-Fi
 * for the `open` trigger (that needs the user), only for `ble` (the camera was just switched on).
 */
export function runAutoPull(reason: 'open' | 'ble'): Promise<void> {
  if (currentPass()) return Promise.resolve();
  const controller = new AbortController();
  const done = runPass(reason, controller.signal).finally(() => {
    setCurrentPass(null);
    useAutoPull.setState(IDLE);
  });
  setCurrentPass({ controller, done });
  return done;
}

async function runPass(reason: 'open' | 'ble', signal: AbortSignal): Promise<void> {
  // cancelling while still connecting must cut the connect short; queued before whoever preempted us connects
  signal.addEventListener('abort', () => useAutoPull.getState().phase === 'connecting' && void closeCamera().catch(() => undefined));
  const { camera } = await getSettings();
  const ap = camera.autoPull;
  if (signal.aborted || ap.mode === 'off' || !isCameraSetUp(camera) || (reason === 'ble' && ap.trigger !== 'open+ble')) return;
  if (connectedMode() !== null || Date.now() - lastAttempt[reason] < COOLDOWN_MS[reason]) return; // somebody has the camera / just tried
  lastAttempt[reason] = Date.now();
  useAutoPull.setState({ ...IDLE, phase: 'connecting' });
  try {
    await withCamera(() => pull(ap, camera.model, signal), { homeOnly: reason === 'open' });
  } catch (e) {
    // on `open` an unreachable camera is the normal case: stay quiet; a cancel is not an error
    if (!signal.aborted && (reason === 'ble' || (e as { code?: string }).code !== 'ERR_TIMEOUT')) useAutoPull.setState({ error: cameraErrorMessage(e) });
  }
}

async function pull(ap: AutoPull, model: string, signal: AbortSignal) {
  if (signal.aborted) return;
  signal.addEventListener('abort', () => void disconnect().catch(() => undefined)); // cancels a running download
  const set = useAutoPull.setState;
  const contents = await listCatalog();
  const stored = await Storage.getItemAsync(WATERMARK);
  const newest = Math.max(...contents.map((c) => c.createdUtc)); // -Infinity on an empty card
  // first run: only shots taken from now on, unless the user chose a cut-off date
  const first = stored === null && ap.onlyNewSince === null && contents.length > 0;
  const watermark = first ? newest + 1 : Number(stored ?? 0);
  if (first) await Storage.setItemAsync(WATERMARK, String(watermark));
  const [known, have] = await Promise.all([existingKeys(), originalKeys()]);
  const plan = planAutoPull(contents, known, have, ap.mode, Math.max(ap.onlyNewSince ?? 0, watermark));
  const total = plan.previews.length + plan.originals.length;
  let done = 0;
  set({ phase: 'previews', total });

  const { failed } = await insertCameraPreviews(plan.previews, {
    model,
    signal,
    onEach: (name) => set({ name, done: done++ }),
  });
  if (!signal.aborted && contents.length) {
    // keep failed shots "new" so the next pass retries them
    const oldestFailed = Math.min(Infinity, ...failed.map((c) => c.createdUtc));
    await Storage.setItemAsync(WATERMARK, String(Math.max(watermark, Math.min(newest + 1, oldestFailed))));
  }

  set({ phase: 'originals' });
  for (const f of plan.originals) {
    if (signal.aborted) break;
    set({ name: f.name, done: done++ });
    const row = await findPhotoByFile({ name: f.name, size: f.size, mtime: f.modified });
    if (!row || row.localUri) continue;
    try {
      await pullOriginal(row, contents);
    } catch (e) {
      if (e instanceof NotOnCardError) continue;
      throw e; // the link is probably gone; the next pass resumes
    }
  }
}

/** Keeps a BLE connection request open so the camera's power-on is observable (cheap: the system waits for it). */
export async function watchBle() {
  const { camera } = await getSettings();
  if (camera.bleId && camera.autoPull.mode !== 'off' && camera.autoPull.trigger === 'open+ble') await bleWatch(camera.bleId).catch(() => undefined);
}

/** Runs a pass whenever the app opens, and when the camera powers on while the app is open. Returns the cleanup. */
export function startAutoPull(): () => void {
  const state = AppState.addEventListener('change', (s) => s === 'active' && void runAutoPull('open'));
  const ble = onBle((e) => {
    if (!e.connected || AppState.currentState !== 'active') return;
    void getSettings().then(({ camera }) => {
      if (e.id.toLowerCase() === camera.bleId.toLowerCase()) void runAutoPull('ble');
    });
  });
  void runAutoPull('open');
  void watchBle();
  return () => {
    state.remove();
    ble.remove();
  };
}

