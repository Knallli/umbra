import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export type AlbumMode = { kind: 'none' } | { kind: 'fixed'; name: string } | { kind: 'perSession' };

export type AutoPull = {
  mode: 'off' | 'previews' | 'jpeg' | 'raw' | 'raw+jpeg';
  trigger: 'open' | 'open+ble';
  /** Ignore camera shots older than this (epoch ms); null = everything not yet known. */
  onlyNewSince: number | null;
  skipLowPower: boolean;
};

export type Settings = {
  saveToPhotos: boolean;
  photosAlbumName: string;
  exportFormat: 'jpeg' | 'heif';
  exportQuality: number;
  /** HEIF export of RAW edits with an HDR gain map. */
  exportHdr: boolean;
  immich: {
    url: string;
    mode: 'off' | 'manual' | 'auto';
    wifiOnly: boolean;
    album: AlbumMode;
    offloadOriginals: boolean;
    /** With offload on: local originals may use this much (GB); the oldest uploaded ones go first. */
    localQuotaGb: number;
  };
  camera: {
    host: string;
    model: string;
    auth: 'ssh' | 'plain';
    fingerprint: string;
    guid: string;
    importRaw: boolean;
    mode: 'smartphone' | 'pcRemote';
    bleId: string;
    gps: boolean;
    autoPull: AutoPull;
  };
};

export const DEFAULT_SETTINGS: Settings = {
  saveToPhotos: false,
  photosAlbumName: 'Umbra',
  exportFormat: 'jpeg',
  exportQuality: 0.9,
  exportHdr: false,
  immich: { url: '', mode: 'off', wifiOnly: true, album: { kind: 'none' }, offloadOriginals: false, localQuotaGb: 20 },
  camera: { host: '', model: '', auth: 'ssh', fingerprint: '', guid: '', importRaw: true, mode: 'smartphone', bleId: '', gps: false,
    autoPull: { mode: 'previews', trigger: 'open+ble', onlyNewSince: null, skipLowPower: true },
  },
};

const KEY = 'settings';
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep-merges stored JSON over the defaults, dropping anything with the wrong type. */
export function mergeSettings(raw: unknown, defaults: Settings = DEFAULT_SETTINGS): Settings {
  const r = isObj(raw) ? raw : {};
  const im = isObj(r.immich) ? r.immich : {};
  const d = defaults.immich;
  const cam = isObj(r.camera) ? r.camera : {};
  const cd = defaults.camera;
  const ap = isObj(cam.autoPull) ? cam.autoPull : {};
  const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T) => (options.includes(v as T) ? (v as T) : fallback);
  const a = im.album;
  const album: AlbumMode =
    isObj(a) && a.kind === 'fixed' && typeof a.name === 'string' && a.name.trim()
      ? { kind: 'fixed', name: a.name }
      : isObj(a) && a.kind === 'perSession'
        ? { kind: 'perSession' }
        : isObj(a) && a.kind === 'none'
          ? { kind: 'none' }
          : d.album;
  return {
    saveToPhotos: bool(r.saveToPhotos, defaults.saveToPhotos),
    photosAlbumName: str(r.photosAlbumName, defaults.photosAlbumName).trim() || defaults.photosAlbumName,
    exportFormat: oneOf(r.exportFormat, ['jpeg', 'heif'], defaults.exportFormat),
    exportQuality:
      typeof r.exportQuality === 'number' && r.exportQuality >= 0.1 && r.exportQuality <= 1 ? r.exportQuality : defaults.exportQuality,
    exportHdr: bool(r.exportHdr, defaults.exportHdr),
    immich: {
      url: str(im.url, d.url),
      mode: oneOf(im.mode, ['off', 'manual', 'auto'], d.mode),
      wifiOnly: bool(im.wifiOnly, d.wifiOnly),
      album,
      offloadOriginals: bool(im.offloadOriginals, d.offloadOriginals),
      localQuotaGb: typeof im.localQuotaGb === 'number' && im.localQuotaGb >= 0 ? im.localQuotaGb : d.localQuotaGb,
    },
    camera: {
      host: str(cam.host, cd.host).trim(),
      model: str(cam.model, cd.model),
      auth: oneOf(cam.auth, ['ssh', 'plain'], cd.auth),
      fingerprint: str(cam.fingerprint, cd.fingerprint),
      guid: typeof cam.guid === 'string' && /^[0-9a-f]{32}$/.test(cam.guid) ? cam.guid : cd.guid,
      importRaw: bool(cam.importRaw, cd.importRaw),
      mode: oneOf(cam.mode, ['smartphone', 'pcRemote'], cd.mode),
      bleId: str(cam.bleId, cd.bleId),
      gps: bool(cam.gps, cd.gps),
      autoPull: {
        mode: oneOf(ap.mode, ['off', 'previews', 'jpeg', 'raw', 'raw+jpeg'], cd.autoPull.mode),
        trigger: oneOf(ap.trigger, ['open', 'open+ble'], cd.autoPull.trigger),
        onlyNewSince: typeof ap.onlyNewSince === 'number' && ap.onlyNewSince > 0 ? ap.onlyNewSince : null,
        skipLowPower: bool(ap.skipLowPower, cd.autoPull.skipLowPower),
      },
    },
  };
}

export type SettingsPatch = Partial<Omit<Settings, 'immich' | 'camera'>> & {
  immich?: Partial<Settings['immich']>;
  camera?: Partial<Settings['camera']>;
};

type State = {
  settings: Settings;
  loaded: boolean;
  load: () => Promise<Settings>;
  update: (patch: SettingsPatch) => Promise<void>;
};

export const useSettings = create<State>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  async load() {
    let raw: unknown = null;
    try {
      raw = JSON.parse((await Storage.getItemAsync(KEY)) ?? 'null');
    } catch {
      // corrupt JSON: fall back to defaults
    }
    const settings = mergeSettings(raw);
    set({ settings, loaded: true });
    return settings;
  },
  async update(patch) {
    const cur = get().loaded ? get().settings : await get().load(); // never merge a patch onto unseen defaults
    const settings = mergeSettings({ ...cur, ...patch, immich: { ...cur.immich, ...patch.immich }, camera: { ...cur.camera, ...patch.camera } });
    set({ settings });
    await Storage.setItemAsync(KEY, JSON.stringify(settings));
  },
}));

/** For non-React code; loads on first use. */
export async function getSettings(): Promise<Settings> {
  const s = useSettings.getState();
  return s.loaded ? s.settings : s.load();
}

const API_KEY = 'immich.apiKey';
export const getApiKey = () => SecureStore.getItemAsync(API_KEY);
export const setApiKey = (key: string) => SecureStore.setItemAsync(API_KEY, key.trim());
export const deleteApiKey = () => SecureStore.deleteItemAsync(API_KEY);

const CAMERA_USER = 'camera.user';
const CAMERA_PASSWORD = 'camera.password';
export async function getCameraCredentials(): Promise<{ user: string; password: string } | null> {
  const [user, password] = await Promise.all([SecureStore.getItemAsync(CAMERA_USER), SecureStore.getItemAsync(CAMERA_PASSWORD)]);
  return user && password ? { user, password } : null;
}
export async function setCameraCredentials(user: string, password: string) {
  await SecureStore.setItemAsync(CAMERA_USER, user.trim());
  await SecureStore.setItemAsync(CAMERA_PASSWORD, password);
}
export async function deleteCameraCredentials() {
  await Promise.all([SecureStore.deleteItemAsync(CAMERA_USER), SecureStore.deleteItemAsync(CAMERA_PASSWORD)]);
}

/** The pairing GUID for plain PTP/IP, generated once and persisted. */
export async function ensureCameraGuid(): Promise<string> {
  const { camera } = await getSettings();
  if (camera.guid) return camera.guid;
  const guid = Array.from(Crypto.getRandomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
  await useSettings.getState().update({ camera: { guid } });
  return guid;
}
