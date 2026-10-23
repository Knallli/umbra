import { getPhoto, patchPhoto } from '@/features/library/repo';
import { createClient, normalizeBaseUrl } from './client';
import { getSettings } from '@/features/settings/settings';
import { getDb } from '@/lib/db';
import { hexToBase64, offloadEligible, offloadOriginal, pin, unpin } from './offload';
import { getNetworkStateAsync } from 'expo-network';
import { afterFailure, backoffMs, MAX_ATTEMPTS, setCameraWifi, skipReason } from './queue';

const mockDelete = jest.fn();
const mockDigest = jest.fn();
let mockExists = true;
const mockGetAsset = jest.fn();

jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    get exists() { return mockExists; }
    digest = (a: string) => mockDigest(a);
    delete = () => mockDelete();
  },
  UploadType: { MULTIPART: 1 },
}));
jest.mock('expo-network', () => ({ getNetworkStateAsync: jest.fn(), NetworkStateType: { WIFI: 'WIFI', ETHERNET: 'ETHERNET' } }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {} }));
jest.mock('@/lib/db', () => ({ getDb: jest.fn(), newId: jest.fn() }));
jest.mock('@/lib/fs', () => ({}));
jest.mock('@/features/library/store', () => ({ bumpLibrary: jest.fn() }));
jest.mock('@/features/library/repo', () => ({ getPhoto: jest.fn(), patchPhoto: jest.fn(), getSession: jest.fn() }));
jest.mock('@/features/settings/settings', () => ({ getSettings: jest.fn(), getApiKey: jest.fn() }));
jest.mock('./client', () => ({ ...jest.requireActual('./client'), getClient: async () => ({ getAsset: mockGetAsset }) }));

describe('normalizeBaseUrl', () => {
  it.each([
    ['https://photos.example.com/', 'https://photos.example.com'],
    ['https://photos.example.com/api', 'https://photos.example.com'],
    ['https://photos.example.com/api/', 'https://photos.example.com'],
    ['  photos.example.com:2283//  ', 'https://photos.example.com:2283'],
    ['http://10.0.0.5:2283/immich/api', 'http://10.0.0.5:2283/immich'],
    ['', ''],
  ])('%s', (input, out) => expect(normalizeBaseUrl(input)).toBe(out));

  it('createClient uses the normalized base', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    globalThis.fetch = fetchMock as never;
    await createClient('photos.example.com/api/', 'k').validateKey();
    expect(fetchMock.mock.calls[0][0]).toBe('https://photos.example.com/api/users/me');
    expect(fetchMock.mock.calls[0][1].headers['x-api-key']).toBe('k');
  });
});

describe('hexToBase64', () => {
  it('converts a SHA-1 hex digest', () => {
    // sha1("abc")
    expect(hexToBase64('a9993e364706816aba3e25717850c26c9cd0d89d')).toBe('qZk+NkcGgWq6PiVxeFDCbJzQ2J0=');
  });
});

describe('offloadOriginal', () => {
  const photo = { id: 'p1', localUri: 'file:///o/a.arw', immichAssetId: 'a1', sha1: 'a9993e364706816aba3e25717850c26c9cd0d89d' };
  const good = { checksum: 'qZk+NkcGgWq6PiVxeFDCbJzQ2J0=', isTrashed: false };
  beforeEach(() => {
    jest.clearAllMocks();
    mockExists = true;
    mockDigest.mockResolvedValue(photo.sha1);
    mockGetAsset.mockResolvedValue(good);
    (getPhoto as jest.Mock).mockResolvedValue(photo);
  });

  it('deletes only after both checksums match', async () => {
    await offloadOriginal('p1');
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(patchPhoto).toHaveBeenCalledWith('p1', { localUri: null });
  });

  it('refuses when the server checksum differs', async () => {
    mockGetAsset.mockResolvedValue({ ...good, checksum: 'nope' });
    await expect(offloadOriginal('p1')).rejects.toThrow(/checksum/);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('refuses when there is no Immich asset id', async () => {
    (getPhoto as jest.Mock).mockResolvedValue({ ...photo, immichAssetId: null });
    await expect(offloadOriginal('p1')).rejects.toThrow(/Not uploaded/);
    expect(mockGetAsset).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('keeps a pinned original until every pin is released', async () => {
    pin('p1');
    pin('p1');
    await expect(offloadOriginal('p1')).rejects.toThrow(/in use/i);
    unpin('p1');
    await expect(offloadOriginal('p1')).rejects.toThrow(/in use/i);
    expect(mockDelete).not.toHaveBeenCalled();
    unpin('p1');
    await offloadOriginal('p1');
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });

  it('refuses when the local file no longer matches or the asset is trashed', async () => {
    mockDigest.mockResolvedValue('00');
    await expect(offloadOriginal('p1')).rejects.toThrow(/changed/);
    mockGetAsset.mockResolvedValue({ ...good, isTrashed: true });
    await expect(offloadOriginal('p1')).rejects.toThrow(/trash/);
    expect(mockDelete).not.toHaveBeenCalled();
  });
});

describe('offloadEligible', () => {
  const photo = { id: 'p1', localUri: 'file:///o/a.arw', immichAssetId: 'a1', sha1: 'a9993e364706816aba3e25717850c26c9cd0d89d' };
  it('offloads oldest first only until local originals fit the quota', async () => {
    jest.clearAllMocks();
    mockExists = true;
    mockDigest.mockResolvedValue(photo.sha1);
    mockGetAsset.mockResolvedValue({ checksum: 'qZk+NkcGgWq6PiVxeFDCbJzQ2J0=', isTrashed: false });
    (getPhoto as jest.Mock).mockImplementation(async (id: string) => ({ ...photo, id }));
    (getSettings as jest.Mock).mockResolvedValue({ immich: { offloadOriginals: true, localQuotaGb: 2 } });
    const rows = [{ id: 'oldest', file_size: 0.6e9 }, { id: 'older', file_size: 0.6e9 }, { id: 'newer', file_size: 0.6e9 }];
    (getDb as jest.Mock).mockResolvedValue({ getFirstAsync: async () => ({ n: 3e9 }), getAllAsync: async () => rows });
    expect((await offloadEligible()).offloaded).toBe(2); // 3 GB - 1.2 GB = 1.8 GB <= 2 GB
    expect((patchPhoto as jest.Mock).mock.calls.map((c) => c[0])).toEqual(['oldest', 'older']);
  });
});

describe('queue backoff', () => {
  it('doubles from 30s and caps at 6h', () => {
    expect(backoffMs(0)).toBe(30_000);
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(3)).toBe(240_000);
    expect(backoffMs(30)).toBe(6 * 3600_000);
  });

  it('gives up after MAX_ATTEMPTS failures', () => {
    expect(afterFailure(MAX_ATTEMPTS - 2, 0).status).toBe('pending');
    expect(afterFailure(MAX_ATTEMPTS - 1, 0)).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS });
    expect(afterFailure(0, 0).nextAttemptAt).toBe(new Date(30_000).toISOString());
  });
});

describe('skipReason', () => {
  it('pauses on the camera Wi-Fi even when Wi-Fi only is off', async () => {
    (getSettings as jest.Mock).mockResolvedValue({ immich: { mode: 'auto', wifiOnly: false } });
    jest.mocked(getNetworkStateAsync).mockResolvedValue({ isConnected: true, isInternetReachable: null, type: 'WIFI' } as never);
    expect(await skipReason()).toBeUndefined();
    setCameraWifi(true);
    expect(await skipReason()).toBe('offline');
  });
});
