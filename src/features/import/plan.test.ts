import { fileKey, planImport, type Candidate } from './plan';

const f = (name: string, kind: Candidate['kind'], folder = '/DCIM/100', size = 10, mtime = 1): Candidate => ({ name, kind, folder, size, mtime });

describe('planImport', () => {
  it('splits duplicates by name+size+mtime', () => {
    const known = f('A.JPG', 'jpeg');
    const { toImport, duplicates } = planImport([known, f('A.JPG', 'jpeg', '/x', 10, 2), f('B.JPG', 'jpeg')], [fileKey(known)]);
    expect(duplicates).toEqual([known]);
    expect(toImport.map((e) => e.name)).toEqual(['A.JPG', 'B.JPG']);
  });

  it('treats the same file seen twice in one scan as a duplicate', () => {
    expect(planImport([f('A.JPG', 'jpeg'), f('A.JPG', 'jpeg')], []).duplicates).toHaveLength(1);
  });

  it('pairs RAW with JPEG/HEIF of the same stem, case-insensitively', () => {
    const raw = f('DSC01.ARW', 'raw');
    const jpg = f('dsc01.jpg', 'jpeg');
    const raw2 = f('DSC02.ARW', 'raw');
    const hif = f('DSC02.HIF', 'heif');
    const { pairs } = planImport([raw, jpg, raw2, hif, f('DSC03.ARW', 'raw')], []);
    expect(pairs).toEqual([[raw, jpg], [raw2, hif]]);
  });

  it('does not pair across folders or with duplicates', () => {
    expect(planImport([f('DSC01.ARW', 'raw', '/a'), f('DSC01.JPG', 'jpeg', '/b')], []).pairs).toHaveLength(0);
    const jpg = f('DSC01.JPG', 'jpeg');
    expect(planImport([f('DSC01.ARW', 'raw'), jpg], [fileKey(jpg)]).pairs).toHaveLength(0);
  });
});
