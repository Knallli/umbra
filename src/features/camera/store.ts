import { blePair, gpsStart, gpsStatus, gpsStop, onDisconnect, onGps, type GpsStatus } from 'camera-link';
import { create } from 'zustand';
import { listCatalog } from './catalog';
import { CameraBusyError, type CameraContent } from './contents';
import { useSettings, getSettings } from '@/features/settings/settings';
import { closeCamera, connectCamera } from './session';

type State = {
  state: 'idle' | 'scanning' | 'connecting' | 'connected' | 'busy' | 'error';
  model: string;
  error: string | null;
  contents: CameraContent[];
  gps: GpsStatus | null;
  /** Scanning is driven by the pairing UI. */
  setScanning: (on: boolean) => void;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  refresh: () => Promise<void>;
  /** BLE pairing; saves bleId and the model name. */
  pairBle: (id: string) => Promise<void>;
  setGps: (on: boolean) => Promise<void>;
  refreshGps: () => Promise<void>;
};

const message = (e: unknown) => String(e instanceof Error ? e.message : e);

export const useCamera = create<State>((set, get) => ({
  state: 'idle',
  model: '',
  error: null,
  contents: [],
  gps: null,
  setScanning: (on) => set((s) => (on ? (s.state === 'idle' || s.state === 'error' ? { state: 'scanning' } : s) : s.state === 'scanning' ? { state: 'idle' } : s)),
  async connect() {
    set({ state: 'connecting', error: null });
    try {
      const { model } = await connectCamera();
      set({ state: 'connected', model });
      await get().refresh();
    } catch (e) {
      await closeCamera().catch(() => undefined);
      set({ state: 'error', error: message(e) });
    }
  },
  async disconnect() {
    await closeCamera().catch(() => undefined);
    set({ state: 'idle', contents: [], error: null });
  },
  async refresh() {
    set({ state: 'busy', error: null });
    try {
      set({ contents: await listCatalog(), state: 'connected' });
    } catch (e) {
      // a busy card leaves the session usable; anything else is a dead link
      set({ state: e instanceof CameraBusyError ? 'connected' : 'error', error: message(e) });
    }
  },
  async pairBle(id) {
    const { name } = await blePair(id);
    await useSettings.getState().update({ camera: { bleId: id, model: name } });
  },
  async setGps(on) {
    if (on) {
      const { camera } = await getSettings();
      if (!camera.bleId) throw new Error('No camera paired');
      await gpsStart(camera.bleId);
    } else {
      await gpsStop();
    }
    await useSettings.getState().update({ camera: { gps: on } });
    await get().refreshGps();
  },
  async refreshGps() {
    set({ gps: await gpsStatus().catch(() => null) });
  },
}));

onGps(() => void useCamera.getState().refreshGps());
onDisconnect(() => useCamera.setState({ state: 'idle', contents: [], error: null }));
