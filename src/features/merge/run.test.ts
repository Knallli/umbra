import * as Engine from 'image-engine';
import { runMerge } from './run';

const mockRemove = jest.fn();
jest.mock('expo-file-system', () => ({ Directory: class {}, File: class { uri: string; constructor(_d: unknown, n: string) { this.uri = `file:///${n}`; } } }));
jest.mock('image-engine', () => ({
  readMetadata: jest.fn(async (u: string) => ({ width: 6000, height: 4000, captureDate: u.endsWith('b.arw') ? '2026-10-24T12:00:01+02:00' : '2026-10-24T12:00:00+02:00' })),
  render: jest.fn(async () => 'file:///t.jpg'),
  autoEnhance: jest.fn(async () => ({ scene: 'general', exposure: 0.4 })),
  mergePhotos: jest.fn(async () => ({ uri: 'file:///out.tiff', width: 6000, height: 4000 })),
  onMergeProgress: jest.fn(() => ({ remove: jest.fn() })),
}));
const mockSave = jest.fn();
jest.mock('@/features/export/export', () => ({ saveEdit: (...a: unknown[]) => mockSave(...a) }));
jest.mock('@/features/culling/queue', () => ({ kickAnalysis: jest.fn() }));
jest.mock('@/features/immich/offload', () => ({ pin: jest.fn(), unpin: jest.fn(), ensureOriginal: jest.fn(async (id: string) => `file:///${id}.arw`) }));
jest.mock('@/features/immich/queue', () => ({ enqueue: jest.fn(), kickQueue: jest.fn() }));
const mockSettings = { saveToPhotos: false, immich: { mode: 'auto' }, photosAlbumName: 'Umbra' };
jest.mock('@/features/settings/settings', () => ({ getSettings: async () => mockSettings }));
const mockRun = jest.fn();
jest.mock('@/lib/db', () => ({ newId: () => 'new', getDb: async () => ({ runAsync: mockRun }) }));
jest.mock('@/lib/fs', () => ({
  docDir: () => 'd',
  ensureDir: () => 'dir',
  removeFile: (u: string) => mockRemove(u),
  uniqueFile: (_d: unknown, name: string) => ({ uri: `file:///${name}`, name, size: 9, digest: async () => 'sha' }),
}));
jest.mock('@/lib/photos', () => ({ saveToPhotos: jest.fn() }));
const mockRepo = { insertPhoto: jest.fn(), finishSession: jest.fn(), createSession: jest.fn(async () => 's') };
const row = (id: string, fileName: string, kind = 'raw') => ({ id, kind, fileName, captureDate: '2026-10-24T12:00:00+02:00', width: 6000, height: 4000, metadata: null });
jest.mock('@/features/library/repo', () => ({
  getPair: async (id: string) => ({ cover: row(id, `${id}.jpg`, 'jpeg'), raw: id === 'x' || id === 'm' ? null : row(`raw-${id}`, `${id}.arw`) }),
  createSession: () => mockRepo.createSession(),
  finishSession: (...a: unknown[]) => mockRepo.finishSession(...a),
  insertPhoto: (...a: unknown[]) => mockRepo.insertPhoto(...a),
  patchPhoto: jest.fn(),
}));

describe('runMerge', () => {
  it('merges the RAW originals in capture order (b is a second later) and records one non-RAW row linked to its sources', async () => {
    const id = await runMerge(['b', 'a', 'c'], 'hdr');
    expect(id).toBe('new');
    expect((Engine.mergePhotos as jest.Mock).mock.calls[0].slice(0, 2)).toEqual([['file:///raw-a.arw', 'file:///raw-c.arw', 'file:///raw-b.arw'], 'hdr']);
    expect(mockRepo.insertPhoto).toHaveBeenCalledWith(expect.objectContaining({ kind: 'jpeg', fileName: 'a-HDR.tiff', mergedFrom: ['b', 'a', 'c'], mergeMode: 'hdr', localUri: 'file:///a-HDR.tiff' }));
    expect(mockRepo.finishSession).toHaveBeenCalledWith('s', 1);
    expect(mockSave).toHaveBeenCalledWith('new', expect.objectContaining({ exposure: 0.4 })); // Auto stored as the recipe, scene dropped
    expect(mockSave.mock.calls[0][1]).not.toHaveProperty('scene');
  });

  it('rejects a selection outside the frame range before touching anything', async () => {
    await expect(runMerge(['a'], 'hdr')).rejects.toThrow();
    await expect(runMerge(Array.from({ length: 10 }, (_, i) => `p${i}`), 'hdr')).rejects.toThrow();
    expect(Engine.mergePhotos).toHaveBeenCalledTimes(1);
  });

  it('refuses HDR without RAW originals before fetching anything', async () => {
    await expect(runMerge(['a', 'x'], 'hdr')).rejects.toMatchObject({ code: 'needsRaw' });
    expect(Engine.mergePhotos).toHaveBeenCalledTimes(1);
  });

  it('keeps the TIFF when only a step after the insert fails', async () => {
    mockRemove.mockClear();
    mockRepo.finishSession.mockRejectedValueOnce(new Error('db busy'));
    expect(await runMerge(['a', 'b'], 'focus')).toBe('new');
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('stores nothing and removes the output when cancelled during the merge', async () => {
    mockRepo.insertPhoto.mockClear();
    const signal = { cancelled: false };
    (Engine.mergePhotos as jest.Mock).mockImplementationOnce(async () => {
      signal.cancelled = true;
      throw new Error('ERR_CANCELLED');
    });
    expect(await runMerge(['a', 'b'], 'focus', undefined, signal)).toBeNull();
    expect(mockRepo.insertPhoto).not.toHaveBeenCalled();
    expect(mockRemove).toHaveBeenCalledWith(expect.stringContaining('-Stack.tiff'));
    expect(mockRun).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM sessions'), ['s']);
  });
});
