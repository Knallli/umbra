import Storage from 'expo-sqlite/kv-store';
import { DEFAULT_SETTINGS, mergeSettings, useSettings } from './settings';

jest.mock('expo-secure-store', () => ({}));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItemAsync: jest.fn(), setItemAsync: jest.fn() } }));

describe('mergeSettings', () => {
  it('falls back to defaults for garbage', () => {
    expect(mergeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings({ saveToPhotos: 'yes', exportFormat: 'png', exportQuality: 7, immich: { mode: 'x', album: { kind: 'fixed' } } })).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and deep-merges immich', () => {
    const s = mergeSettings({ saveToPhotos: true, immich: { url: 'https://a', album: { kind: 'fixed', name: 'X' } } });
    expect(s.saveToPhotos).toBe(true);
    expect(s.immich).toMatchObject({ url: 'https://a', mode: 'off', wifiOnly: true, album: { kind: 'fixed', name: 'X' } });
  });
});

describe('update before load', () => {
  it('merges onto the stored settings instead of the defaults', async () => {
    (Storage.getItemAsync as jest.Mock).mockResolvedValue(JSON.stringify({ immich: { url: 'https://stored' } }));
    useSettings.setState({ settings: DEFAULT_SETTINGS, loaded: false });
    await useSettings.getState().update({ saveToPhotos: true });
    expect(useSettings.getState().settings.immich.url).toBe('https://stored');
    expect(JSON.parse((Storage.setItemAsync as jest.Mock).mock.calls[0][1]).immich.url).toBe('https://stored');
  });
});
