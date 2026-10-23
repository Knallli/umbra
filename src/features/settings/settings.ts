import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export type AlbumMode = { kind: 'none' } | { kind: 'fixed'; name: string } | { kind: 'perSession' };

export type Settings = {
  saveToPhotos: boolean;
  photosAlbumName: string;
  exportFormat: 'jpeg' | 'heif';
  exportQuality: number;
  immich: {
    url: string;
    mode: 'off' | 'manual' | 'auto';
    wifiOnly: boolean;
    album: AlbumMode;
    offloadOriginals: boolean;
  };
};

export const DEFAULT_SETTINGS: Settings = {
  saveToPhotos: false,
  photosAlbumName: 'Umbra',
  exportFormat: 'jpeg',
  exportQuality: 0.9,
  immich: { url: '', mode: 'off', wifiOnly: true, album: { kind: 'none' }, offloadOriginals: false },
};

const KEY = 'settings';
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep-merges stored JSON over the defaults, dropping anything with the wrong type. */
export function mergeSettings(raw: unknown, defaults: Settings = DEFAULT_SETTINGS): Settings {
  const r = isObj(raw) ? raw : {};
  const im = isObj(r.immich) ? r.immich : {};
  const d = defaults.immich;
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
    immich: {
      url: str(im.url, d.url),
      mode: oneOf(im.mode, ['off', 'manual', 'auto'], d.mode),
      wifiOnly: bool(im.wifiOnly, d.wifiOnly),
      album,
      offloadOriginals: bool(im.offloadOriginals, d.offloadOriginals),
    },
  };
}

export type SettingsPatch = Partial<Omit<Settings, 'immich'>> & { immich?: Partial<Settings['immich']> };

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
    const settings = mergeSettings({ ...cur, ...patch, immich: { ...cur.immich, ...patch.immich } });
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
