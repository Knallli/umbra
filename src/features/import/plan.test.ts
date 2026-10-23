import { fileKey, planImport, type Candidate, type Known } from './plan';

const H = 3600 * 1000;
const known = (...es: Candidate[]): Known => new Map(es.map((e) => [fileKey(e), [e.mtime]]));
const f = (name: string, kind: Candidate['kind'], folder = '/DCIM/100', size = 10, mtime = 1): Candidate => ({ name, kind, folder, size, mtime });

describe('planImport', () => {
  it('splits duplicates by name+size, tolerating a time-zone gap in mtime', () => {
    const a = f('A.JPG', 'jpeg');
    const sameViaWifi = f('A.JPG', 'jpeg', '/x', 10, 1 + 9 * H);
    const { toImport, duplicates } = planImport([a, sameViaWifi, f('A.JPG', 'jpeg', '/x', 11), f('B.JPG', 'jpeg')], known(a));
    expect(duplicates).toEqual([a, sameViaWifi]);
    expect(toImport.map((e) => [e.name, e.size])).toEqual([['A.JPG', 11], ['B.JPG', 10]]);
    expect(fileKey(a)).toBe('A.JPG|10');
  });

  it('imports a same-name, same-size RAW shot days later (file number reset)', () => {
    const old = f('DSC00001.ARW', 'raw');
    const later = f('DSC00001.ARW', 'raw', '/DCIM/100', 10, 1 + 5 * 24 * H);
    expect(planImport([later], known(old)).toImport).toEqual([later]);
  });

  it('treats the same file seen twice in one scan as a duplicate', () => {
    expect(planImport([f('A.JPG', 'jpeg'), f('A.JPG', 'jpeg')], new Map()).duplicates).toHaveLength(1);
  });

  it('pairs RAW with JPEG/HEIF of the same stem, case-insensitively', () => {
    const raw = f('DSC01.ARW', 'raw');
    const jpg = f('dsc01.jpg', 'jpeg');
    const raw2 = f('DSC02.ARW', 'raw');
    const hif = f('DSC02.HIF', 'heif');
    const { pairs } = planImport([raw, jpg, raw2, hif, f('DSC03.ARW', 'raw')], new Map());
    expect(pairs).toEqual([[raw, jpg], [raw2, hif]]);
  });

  it('does not pair across folders or with duplicates', () => {
    expect(planImport([f('DSC01.ARW', 'raw', '/a'), f('DSC01.JPG', 'jpeg', '/b')], new Map()).pairs).toHaveLength(0);
    const jpg = f('DSC01.JPG', 'jpeg');
    expect(planImport([f('DSC01.ARW', 'raw'), jpg], known(jpg)).pairs).toHaveLength(0);
  });
});
