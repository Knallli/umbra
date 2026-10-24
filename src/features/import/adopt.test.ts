import * as Engine from 'image-engine';
import { patchPhoto } from '@/features/library/repo';
import type { Photo } from '@/lib/db';
import { adoptOriginal } from './adopt';

jest.mock('expo-file-system', () => ({ File: class { uri = 'file:///thumb'; } }));
jest.mock('image-engine', () => ({ readMetadata: jest.fn(), render: jest.fn() }));
jest.mock('@/features/immich/queue', () => ({ enqueue: jest.fn(), kickQueue: jest.fn() }));
jest.mock('@/features/library/repo', () => ({ getPhoto: jest.fn(async () => null), patchPhoto: jest.fn() }));
jest.mock('@/features/settings/settings', () => ({ getSettings: async () => ({ saveToPhotos: false, immich: { mode: 'off' } }) }));
jest.mock('@/lib/fs', () => ({ docDir: () => 'd', ensureDir: () => 'dir', removeFile: jest.fn() }));
jest.mock('@/lib/photos', () => ({ saveToPhotos: jest.fn() }));

const row = { id: 'p', kind: 'jpeg', pairId: null, thumbUri: 't', previewUri: 'v', photosAssetId: null, immichAssetId: null } as unknown as Photo;
const copy = { uri: 'file:///copy', digest: async () => 'sha' } as never;

describe('adoptOriginal', () => {
  beforeEach(() => jest.clearAllMocks());

  it('leaves the row untouched when the file does not decode', async () => {
    (Engine.readMetadata as jest.Mock).mockRejectedValue(new Error('ERR_DECODE'));
    await expect(adoptOriginal(row, copy)).rejects.toThrow('ERR_DECODE');
    expect(patchPhoto).not.toHaveBeenCalled();
  });

  it('keeps the original referenced when the thumbnails cannot be rendered', async () => {
    (Engine.readMetadata as jest.Mock).mockResolvedValue({ width: 4, height: 3 });
    (Engine.render as jest.Mock).mockRejectedValue(new Error('ERR_ENCODE'));
    const p = await adoptOriginal(row, copy);
    expect(patchPhoto).toHaveBeenCalledWith('p', { localUri: 'file:///copy', sha1: 'sha' });
    expect(p.localUri).toBe('file:///copy');
  });
});
