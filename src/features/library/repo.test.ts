import { getDb } from '@/lib/db';
import Storage from 'expo-sqlite/kv-store';
import { dayKey, deletePhoto, dropImmichDuplicates, filterCounts, listPhotos, markCameraSeen, pairOrphans } from './repo';

jest.mock('@/lib/db', () => ({ getDb: jest.fn(), rowToPhoto: (r: object) => r, toRel: (u: string) => u }));
jest.mock('@/lib/fs', () => ({ removeFile: jest.fn() }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {} }));
jest.mock('./store', () => ({ bumpLibrary: jest.fn() }));

it('dayKey uses the camera-local date, falling back to created_at', () => {
  expect(dayKey('2026-10-23T23:30:00+02:00', '2026-10-24T00:00:00Z')).toBe('2026-10-23');
  const d = new Date('2026-03-05T12:00:00Z');
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  expect(dayKey(null, d.toISOString())).toBe(local);
});

it('pairOrphans links a RAW and a JPEG by base name within 36 h only', async () => {
  const h = 3600_000;
  const rows = [
    { id: 'raw1', file_name: 'DSC00101.ARW', kind: 'raw', file_mtime: 0 },
    { id: 'jpg1', file_name: 'dsc00101.jpg', kind: 'jpeg', file_mtime: 2 * h }, // other source, other zone
    { id: 'raw2', file_name: 'DSC00102.ARW', kind: 'raw', file_mtime: 0 },
    { id: 'jpg2', file_name: 'DSC00102.JPG', kind: 'jpeg', file_mtime: 400 * 24 * h }, // counter reset, a year later
  ];
  const runAsync = jest.fn();
  (getDb as jest.Mock).mockResolvedValue({ getAllAsync: async () => rows, runAsync });
  expect(await pairOrphans()).toBe(1);
  expect(runAsync.mock.calls.map((c) => c[1])).toEqual([['jpg1', 'raw1'], ['raw1', 'jpg1']]);
});

it('dropImmichDuplicates carries rating/flag over, unpairs siblings, then deletes the synced copies', async () => {
  const runAsync = jest.fn();
  const dupes = [{ id: 'dup1', immich_asset_id: 'a1', rating: 3, flag: 'pick' }, { id: 'dup2', immich_asset_id: 'a2', rating: 0, flag: null }];
  (getDb as jest.Mock).mockResolvedValue({ getAllAsync: async () => dupes, getFirstAsync: async () => null, runAsync });
  expect(await dropImmichDuplicates()).toBe(2);
  expect(runAsync.mock.calls.map((c) => [c[0].split(' ')[0], c[1]])).toEqual([
    ['UPDATE', [3, 'pick', 'a1', 'dup1']],
    ['UPDATE', [0, null, 'a2', 'dup2']],
    ['UPDATE', ['dup1', 'dup2']],
    ['DELETE', ['dup1', 'dup2']],
  ]);
});

it('deletePhoto keeps a sibling from another source and only unpairs it', async () => {
  const runAsync = jest.fn();
  const target = { id: 'jpg', session_id: 'immich-s', immich_asset_id: 'a1' };
  const getAllAsync = jest.fn(async (_sql: string, _args: unknown[]) => [] as object[]); // no sibling in the same session
  (getDb as jest.Mock).mockResolvedValue({ getFirstAsync: jest.fn().mockResolvedValueOnce(target).mockResolvedValue(null), getAllAsync, runAsync });
  (Storage as any).getItemAsync = async () => null;
  (Storage as any).setItemAsync = jest.fn();
  await deletePhoto('jpg');
  expect(getAllAsync.mock.calls[0][1]).toEqual(['jpg', 'immich-s']);
  expect(runAsync.mock.calls.map((c) => [c[0].split(' ')[0], c[1]])).toEqual([['UPDATE', ['jpg']], ['DELETE', ['jpg']]]);
});

it('markCameraSeen stamps rows whose file is on the card and clears rows whose file is gone', async () => {
  const year = 400 * 24 * 3600_000;
  const rows = [
    { id: 'here', file_name: 'DSC1.JPG', file_size: 10, file_mtime: 1000, camera_seen_at: null },
    { id: 'gone', file_name: 'DSC2.JPG', file_size: 10, file_mtime: 1000, camera_seen_at: 5 },
    { id: 'never', file_name: 'DSC3.JPG', file_size: 10, file_mtime: 1000, camera_seen_at: null },
    { id: 'reset', file_name: 'DSC1.JPG', file_size: 10, file_mtime: 1000 + year, camera_seen_at: 5 }, // same name, a year later
  ];
  const runAsync = jest.fn();
  (getDb as jest.Mock).mockResolvedValue({ getAllAsync: async () => rows, runAsync, withTransactionAsync: async (fn: () => Promise<void>) => fn() });
  await markCameraSeen([{ name: 'DSC1.JPG', size: 10, mtime: 2000 }], 99);
  expect(runAsync.mock.calls.map((c) => [c[0], c[1]])).toEqual([
    ['UPDATE photos SET camera_seen_at = ? WHERE id = ?', [99, 'here']],
    ['UPDATE photos SET camera_seen_at = NULL WHERE id = ?', ['gone']],
    ['UPDATE photos SET camera_seen_at = NULL WHERE id = ?', ['reset']],
  ]);
});

it('filterCounts and listPhotos apply the type and album filter to the grid query', async () => {
  const getFirstAsync = jest.fn(async (_sql: string, _args: unknown[]) => ({ all: 5, picks: 2, rated: null, rejected: 1 }));
  const getAllAsync = jest.fn(async (_sql: string, _args: unknown[]) => [] as object[]);
  (getDb as jest.Mock).mockResolvedValue({ getFirstAsync, getAllAsync });
  expect(await filterCounts({ type: 'raw', albumId: 'a1' })).toEqual({ all: 5, picks: 2, rated: 0, rejected: 1, best: 0, blurry: 0, eyes: 0, bursts: 0 });
  expect(getFirstAsync.mock.calls[0][0]).toContain('r.id IS NOT NULL');
  expect(getFirstAsync.mock.calls[0][1]).toEqual(['a1']);
  await listPhotos({ type: 'jpeg' });
  expect(getAllAsync.mock.calls[0][0]).toContain("p.kind != 'raw' AND r.id IS NULL");
});

it('culling filters never suggest rejected photos and a burst scope lists all members', async () => {
  const getFirstAsync = jest.fn(async (_sql: string, _args: unknown[]) => ({ all: 9, blurry: 3, bursts: 2 }));
  const getAllAsync = jest.fn(async (_sql: string, _args: unknown[]) => [{ id: 'a', kind: 'jpeg', burst_size: 4 }] as object[]);
  (getDb as jest.Mock).mockResolvedValue({ getFirstAsync, getAllAsync });
  expect(await filterCounts({ sessionId: 's1' })).toMatchObject({ all: 9, blurry: 3, bursts: 2, best: 0 });
  expect(getFirstAsync.mock.calls[0][0]).toContain("p.sharpness < 0.3 AND p.flag IS NOT 'reject'");
  expect(getFirstAsync.mock.calls[0][1]).toEqual(['s1']);
  const [{ data }] = await listPhotos({ filter: 'bursts' });
  expect(getAllAsync.mock.calls[0][0]).toContain('p.burst_best = 1');
  expect((data[0] as { burstSize: number }).burstSize).toBe(4);
  await listPhotos({ filter: 'blurry', burstId: 'b-1' });
  expect(getAllAsync.mock.calls[1][0]).not.toContain('p.sharpness < 0.3');
  expect(getAllAsync.mock.calls[1][1]).toEqual(['b-1']);
});
