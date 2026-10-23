import { assetToPhoto } from './library';
import { base64ToHex, hexToBase64 } from './offload';

jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {} }));
jest.mock('@/lib/db', () => ({ newId: () => 'id1' }));
jest.mock('@/lib/fs', () => ({}));
jest.mock('@/features/library/repo', () => ({}));
jest.mock('@/features/library/store', () => ({}));
jest.mock('@/features/settings/settings', () => ({}));
jest.mock('./client', () => ({}));

const asset = {
  id: 'a1', checksum: hexToBase64('da39a3ee5e6b4b0d3255bfef95601890afd80709'), originalFileName: 'DSC00101.ARW', isTrashed: false, type: 'IMAGE',
  fileCreatedAt: '2026-10-09T12:00:00.000Z', fileModifiedAt: '2026-10-09T12:00:00.000Z', localDateTime: '2026-10-09T14:00:00.000Z',
  exifInfo: { exifImageWidth: 6192, exifImageHeight: 4128, fileSizeInByte: 25_000_000, model: 'ILCE-6700', fNumber: 2.8, exposureTime: '1/250', rating: 3 },
};

describe('assetToPhoto', () => {
  it('maps an Immich asset to an offloaded library row', () => {
    const p = assetToPhoto(asset, 's1', 'file:///t')!;
    expect(p).toMatchObject({
      fileName: 'DSC00101.ARW', kind: 'raw', fileSize: 25_000_000, localUri: null, previewUri: 'file:///t', thumbUri: 'file:///t',
      width: 6192, height: 4128, captureDate: '2026-10-09T14:00:00.000', rating: 3, immichAssetId: 'a1',
      sha1: 'da39a3ee5e6b4b0d3255bfef95601890afd80709', fileMtime: Date.parse('2026-10-09T12:00:00.000Z'),
    });
    expect(p.metadata).toMatchObject({ aperture: 2.8, shutter: '1/250', model: 'ILCE-6700' });
  });

  it('skips videos and unknown formats', () => {
    expect(assetToPhoto({ ...asset, type: 'VIDEO' }, 's1', 'x')).toBeNull();
    expect(assetToPhoto({ ...asset, originalFileName: 'C0001.MP4' }, 's1', 'x')).toBeNull();
  });
});

it('base64ToHex inverts hexToBase64', () => {
  expect(base64ToHex(hexToBase64('00ff10'))).toBe('00ff10');
});
