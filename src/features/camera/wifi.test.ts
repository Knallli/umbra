import { download } from 'camera-link';
import { wifiSource } from './wifi';
import type { CameraContent } from './contents';

jest.mock('camera-link', () => ({ download: jest.fn(async () => 0) }));

const contents: CameraContent[] = [
  {
    contentId: 9, createdUtc: 1,
    files: [
      { fileId: 1, path: 'A:/DCIM/100MSDCF/DSC1.JPG', name: 'DSC1.JPG', folder: '100MSDCF', format: 0x3801, kind: 'jpeg', size: 10, modified: 5 },
      { fileId: 2, path: 'A:/DCIM/100MSDCF/DSC1.ARW', name: 'DSC1.ARW', folder: '100MSDCF', format: 0xb101, kind: 'raw', size: 20, modified: 5 },
    ],
  },
];

describe('wifiSource', () => {
  it('labels with the model, filters RAW and maps fields', () => {
    const s = wifiSource(contents, { importRaw: false, model: 'ILCE-6700' });
    expect(s.label).toBe('ILCE-6700');
    expect(s.entries.map((e) => [e.name, e.size, e.mtime, e.kind, e.folder])).toEqual([['DSC1.JPG', 10, 5, 'jpeg', '100MSDCF']]);
    expect(wifiSource(contents, { importRaw: true }).entries).toHaveLength(2);
  });

  it('fetch downloads with fileRef 1<<24|fileId to the dest uri', async () => {
    const [, raw] = wifiSource(contents, { importRaw: true }).entries;
    await raw.fetch({ uri: 'file:///d/DSC1.ARW' } as never);
    expect(download).toHaveBeenCalledWith(9, (1 << 24) | 2, 20, 'file:///d/DSC1.ARW', 4 * 1024 * 1024);
  });

  it('uses 512 KiB chunks in smartphone mode', async () => {
    const [jpeg] = wifiSource(contents, { importRaw: true, mode: 'smartphone' }).entries;
    await jpeg.fetch({ uri: 'file:///d/DSC1.JPG' } as never);
    expect(download).toHaveBeenLastCalledWith(9, (1 << 24) | 1, 10, 'file:///d/DSC1.JPG', 512 * 1024);
  });
});
