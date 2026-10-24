import Storage from 'expo-sqlite/kv-store';
import { DEFAULT_SETTINGS, ensureCameraGuid, mergeSettings, useSettings } from './settings';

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

describe('export settings', () => {
  it('validates exportHdr (default off)', () => {
    expect(DEFAULT_SETTINGS.exportHdr).toBe(false);
    expect(mergeSettings({ exportHdr: 'yes' }).exportHdr).toBe(false);
    expect(mergeSettings({ exportHdr: true }).exportHdr).toBe(true);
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

describe('camera settings', () => {
  it('defaults and validates the camera group', () => {
    expect(DEFAULT_SETTINGS.camera).toEqual({ host: '', model: '', auth: 'ssh', fingerprint: '', guid: '', importRaw: true, mode: 'smartphone', bleId: '', gps: false, autoPull: { mode: 'previews', trigger: 'open+ble', onlyNewSince: null, skipLowPower: true } });
    const bad = mergeSettings({ camera: { host: 5, auth: 'x', guid: 'nothex', importRaw: 'no', mode: 'x', bleId: 3, gps: 'on' } });
    expect(bad.camera).toEqual(DEFAULT_SETTINGS.camera);
    expect(mergeSettings({ camera: { autoPull: { mode: 'x', trigger: 1, onlyNewSince: -5, skipLowPower: 'no' } } }).camera.autoPull).toEqual(DEFAULT_SETTINGS.camera.autoPull);
    expect(mergeSettings({ camera: { autoPull: { mode: 'raw+jpeg', trigger: 'open', onlyNewSince: 5, skipLowPower: false } } }).camera.autoPull).toEqual({ mode: 'raw+jpeg', trigger: 'open', onlyNewSince: 5, skipLowPower: false });
    const ok = mergeSettings({ camera: { host: ' 10.0.0.2 ', auth: 'plain', guid: 'a'.repeat(32), importRaw: false, mode: 'pcRemote', bleId: 'B1', gps: true } });
    expect(ok.camera).toMatchObject({ host: '10.0.0.2', auth: 'plain', guid: 'a'.repeat(32), importRaw: false, mode: 'pcRemote', bleId: 'B1', gps: true });
  });

  it('merges a camera patch and generates the guid once', async () => {
    (Storage.getItemAsync as jest.Mock).mockResolvedValue(null);
    useSettings.setState({ settings: DEFAULT_SETTINGS, loaded: false });
    await useSettings.getState().update({ camera: { host: '1.2.3.4' } });
    const guid = await ensureCameraGuid();
    expect(guid).toMatch(/^[0-9a-f]{32}$/);
    expect(await ensureCameraGuid()).toBe(guid);
    expect(useSettings.getState().settings.camera.host).toBe('1.2.3.4');
  });
});
