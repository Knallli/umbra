import { inImmich } from './known';

jest.mock('./client', () => ({ getClient: jest.fn() }));
jest.mock('./library', () => ({ CAMERA_MODEL: 'ILCE-6700' }));
jest.mock('./queue', () => ({ skipReason: jest.fn() }));

describe('inImmich', () => {
  const t = Date.parse('2026-10-09T14:00:00Z');
  const size = 28_000_000;
  const entries = ['DSC00101.ARW', 'DSC00102.JPG', 'DSC00103.ARW', 'DSC00104.ARW', 'DSC00105.ARW'].map((name) => ({ name, size, mtime: t }));
  const at = (originalFileName: string, fileCreatedAt: string, fileSizeInByte: number | null = size) => ({ originalFileName, fileCreatedAt, exifInfo: { fileSizeInByte } });

  it('matches name, size and the time-zone window only', () => {
    const known = inImmich(entries, [
      at('dsc00101.arw', '2026-10-09T16:00:00Z'), // 2 h off: camera clock vs. EXIF zone
      at('DSC00102.JPG', '2025-10-09T14:00:00Z'), // same name a year earlier: counter reset
      at('DSC00103.JPG', '2026-10-09T14:00:00Z'), // only the JPEG sibling is there
      at('DSC00104.ARW', '2026-10-09T14:00:00Z', 27_000_000), // same name from another Sony body
      at('DSC00105.ARW', '2026-10-09T14:00:00Z', null), // size unknown: never assume present
    ]);
    expect([...known].map((e) => e.name)).toEqual(['DSC00101.ARW']);
  });
});
