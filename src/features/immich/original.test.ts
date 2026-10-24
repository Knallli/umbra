import type { Photo } from '@/lib/db';
import { OriginalError, resolveOriginal, type OriginalSources } from './offload';

let mockExists = true;
jest.mock('expo-file-system', () => ({
  File: class {
    get exists() {
      return mockExists;
    }
  },
}));
jest.mock('@/lib/db', () => ({ getDb: jest.fn() }));
jest.mock('@/lib/fs', () => ({}));
jest.mock('@/features/library/repo', () => ({ getPhoto: jest.fn(), patchPhoto: jest.fn() }));
jest.mock('@/features/settings/settings', () => ({ getSettings: jest.fn() }));
jest.mock('./client', () => ({ getClient: jest.fn() }));

const photo = (patch: Partial<Photo>) => ({ localUri: null, immichAssetId: null, sha1: null, cameraSeenAt: null, ...patch }) as Photo;
const sources = (): jest.Mocked<OriginalSources> => ({
  immich: jest.fn(async (_p: Photo) => 'file:///from-immich'),
  camera: jest.fn(async (_p: Photo) => 'file:///from-camera'),
});

describe('resolveOriginal source order', () => {
  beforeEach(() => {
    mockExists = true;
  });

  it('prefers the local file', async () => {
    const s = sources();
    expect(await resolveOriginal(photo({ localUri: 'file:///local', immichAssetId: 'a', sha1: 'x', cameraSeenAt: 1 }), s)).toBe('file:///local');
    expect(s.immich).not.toHaveBeenCalled();
    expect(s.camera).not.toHaveBeenCalled();
  });

  it('goes to Immich when the local file is gone, before the camera', async () => {
    mockExists = false;
    const s = sources();
    const seen: string[] = [];
    expect(await resolveOriginal(photo({ localUri: 'file:///gone', immichAssetId: 'a', sha1: 'x', cameraSeenAt: 1 }), s, { onSource: (x) => seen.push(x) })).toBe('file:///from-immich');
    expect(s.camera).not.toHaveBeenCalled();
    expect(seen).toEqual(['immich']);
  });

  it('falls back to the camera when Immich fails', async () => {
    const s = sources();
    s.immich.mockRejectedValue(new Error('offline'));
    expect(await resolveOriginal(photo({ immichAssetId: 'a', sha1: 'x', cameraSeenAt: 1 }), s)).toBe('file:///from-camera');
  });

  it('uses the camera for a camera-only photo and ignores an Immich id without checksum', async () => {
    const s = sources();
    expect(await resolveOriginal(photo({ immichAssetId: 'a', cameraSeenAt: 1 }), s)).toBe('file:///from-camera');
    expect(s.immich).not.toHaveBeenCalled();
  });

  it('throws unavailable when no source holds it', async () => {
    await expect(resolveOriginal(photo({}), sources())).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('throws a typed error from the last source tried', async () => {
    const s = sources();
    s.camera.mockRejectedValue(new Error('timeout'));
    await expect(resolveOriginal(photo({ cameraSeenAt: 1 }), s)).rejects.toMatchObject({ code: 'cameraFailed' });
    s.immich.mockRejectedValue(new OriginalError('checksum'));
    await expect(resolveOriginal(photo({ immichAssetId: 'a', sha1: 'x' }), s)).rejects.toMatchObject({ code: 'checksum' });
  });
});
