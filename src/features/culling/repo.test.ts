import { getDb } from '@/lib/db';
import { burstCandidates, pendingForAnalysis, rejectBlurry, saveAnalysis, sessionStats, unrejectMany, writeBursts } from './repo';

jest.mock('@/lib/db', () => ({ getDb: jest.fn(), toAbs: (u: string) => `file:///docs/${u}` }));
jest.mock('@/features/library/store', () => ({ bumpLibrary: jest.fn() }));

const mockDb = (db: object) => (getDb as jest.Mock).mockResolvedValue({ withTransactionAsync: async (fn: () => Promise<void>) => fn(), ...db });

it('pendingForAnalysis asks for unanalysed originals, skips failed ids and maps the day', async () => {
  const getAllAsync = jest.fn(async (_sql: string, _args: unknown[]) => [{ id: 'a', local_uri: 'originals/s/a.jpg', capture_date: '2026-10-23T14:03:22', created_at: '2026-10-24T00:00:00Z' }]);
  mockDb({ getAllAsync });
  expect(await pendingForAnalysis(['bad'], 20)).toEqual([{ id: 'a', uri: 'file:///docs/originals/s/a.jpg', day: '2026-10-23' }]);
  expect(getAllAsync.mock.calls[0][0]).toContain('local_uri IS NOT NULL');
  expect(getAllAsync.mock.calls[0][0]).toContain('id NOT IN (?)');
  expect(getAllAsync.mock.calls[0][1]).toEqual([1, 'bad', 20]);
});

it('saveAnalysis writes version -1 with unknown signals for a failed photo', async () => {
  const runAsync = jest.fn();
  mockDb({ runAsync });
  await saveAnalysis('a', null);
  expect(runAsync.mock.calls[0][1]).toEqual([-1, null, null, null, null, null, null, null, 'a']);
});

it('writeBursts only touches rows whose burst changed and releases photos that left a burst', async () => {
  const runAsync = jest.fn();
  const have = [
    { id: 'a', burst_id: null, burst_best: null },
    { id: 'b', burst_id: 'b-a', burst_best: 1 }, // unchanged
    { id: 'c', burst_id: 'b-old', burst_best: 0 }, // no longer in a burst
  ];
  mockDb({ getAllAsync: async () => have, runAsync });
  expect(await writeBursts(['a', 'b', 'c'], [{ burstId: 'b-a', ids: ['a', 'b'], bestId: 'b' }])).toBe(2);
  expect(runAsync.mock.calls.map((c) => c[1])).toEqual([['b-a', 0, 'a'], [null, null, 'c']]);
});

it('burstCandidates parses time and print, tolerating a bad date', async () => {
  mockDb({ getAllAsync: async () => [{ id: 'a', file_name: 'A.JPG', capture_date: 'x', created_at: 'y', quality: 0.5, sharpness: 0.7, eyes_closed: null, feature_print: null }] });
  expect(await burstCandidates(['2026-10-23'])).toEqual([{ id: 'a', fileName: 'A.JPG', t: null, print: null, quality: 0.5, sharpness: 0.7, eyesClosed: 0 }]);
  expect(await burstCandidates([])).toEqual([]);
});

it('rejectBlurry flags only unflagged blurry photos (both pair halves) and unrejectMany reverts them', async () => {
  const runAsync = jest.fn();
  mockDb({ getAllAsync: async () => [{ id: 'a' }, { id: 'b' }], runAsync });
  expect(await rejectBlurry('s1')).toEqual(['a', 'b']);
  expect(runAsync.mock.calls[0][0]).toContain("flag = 'reject'");
  expect(runAsync.mock.calls[0][1]).toEqual(['a', 'b', 'a', 'b']);
  await unrejectMany(['a']);
  expect(runAsync.mock.calls[1][0]).toContain('flag = NULL');
  mockDb({ getAllAsync: async () => [], runAsync });
  expect(await rejectBlurry('s1')).toEqual([]);
  expect(runAsync).toHaveBeenCalledTimes(2); // reject + unreject, nothing for the empty result
});

it('sessionStats defaults missing sums to zero', async () => {
  mockDb({ getFirstAsync: async () => ({ total: 4, analyzed: 4, bursts: 1, blurry: null, eyes: 2 }) });
  expect(await sessionStats('s1')).toEqual({ total: 4, analyzed: 4, bursts: 1, blurry: 0, eyesClosed: 2 });
});
