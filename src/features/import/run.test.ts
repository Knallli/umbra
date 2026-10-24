import { enqueue, kickQueue } from '@/features/immich/queue';
import { runImport } from './run';

const mockRemove = jest.fn();

jest.mock('expo-file-system', () => ({ Directory: class {}, File: class { uri = 'file:///x'; } }));
jest.mock('image-engine', () => ({ readMetadata: jest.fn(async () => ({ width: 1, height: 1 })), render: jest.fn(async () => 'file:///t.jpg') }));
jest.mock('@/features/immich/known', () => ({ withoutImmichCopies: async (entries: unknown[]) => ({ entries, known: 0 }) }));
jest.mock('@/features/immich/library', () => ({ syncImmichLibrary: jest.fn(async () => ({ added: 0 })) }));
jest.mock('@/features/immich/queue', () => ({ enqueue: jest.fn(), kickQueue: jest.fn() }));
const mockSettings = { saveToPhotos: false, immich: { mode: 'off' } };
jest.mock('@/features/settings/settings', () => ({ getSettings: async () => mockSettings }));
jest.mock('@/lib/db', () => ({ newId: () => 'id' }));
jest.mock('@/lib/fs', () => ({
  docDir: () => 'd',
  ensureDir: () => 'dir',
  removeFile: (u: string) => mockRemove(u),
  uniqueFile: () => ({ uri: 'file:///copy', size: 3, digest: async () => 'sha' }),
}));
jest.mock('@/lib/photos', () => ({ saveToPhotos: jest.fn() }));
jest.mock('./plan', () => ({ planImport: () => ({ toImport: [mockJpg, mockRaw], duplicates: [], pairs: [[mockRaw, mockJpg]] }) }));
const mockFetch = jest.fn<Promise<void>, [unknown]>(async () => undefined);
const mockJpg = { name: 'a.jpg', size: 3, mtime: 1, kind: 'jpeg', folder: 'f', fetch: (d: unknown) => mockFetch(d) };
const mockRaw = { name: 'a.arw', size: 3, mtime: 1, kind: 'raw', folder: 'f', fetch: async () => undefined };
const mockFind = jest.fn(async (..._a: unknown[]): Promise<object | null> => null);
const mockAdopt = jest.fn(async (p: object) => p);
jest.mock('./adopt', () => ({ adoptOriginal: (...a: [object]) => mockAdopt(...a) }));
const mockRepo = { insertPhoto: jest.fn(), patchPhoto: jest.fn() };
jest.mock('@/features/library/repo', () => ({
  createSession: async () => 's',
  originalKeys: async () => new Set(),
  findPhotoByFile: (...a: unknown[]) => mockFind(...a),
  finishSession: jest.fn(),
  insertPhoto: (...a: unknown[]) => mockRepo.insertPhoto(...a),
  patchPhoto: (...a: unknown[]) => mockRepo.patchPhoto(...a),
}));

describe('runImport', () => {
  it('keeps the copied original when a step after insertPhoto fails', async () => {
    mockRepo.patchPhoto.mockRejectedValue(new Error('db busy'));
    const s = await runImport({ label: 'card', entries: [] });
    expect(s.imported).toBe(2);
    expect(s.failed).toEqual([]);
    expect(s.warnings).toEqual([{ name: 'a.arw', error: 'db busy' }]);
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('removes the copy when the row was never inserted', async () => {
    mockRepo.insertPhoto.mockRejectedValue(new Error('disk full'));
    const s = await runImport({ label: 'card', entries: [] });
    expect(s.failed).toHaveLength(2);
    expect(mockRemove).toHaveBeenCalledWith('file:///copy');
  });

  it('fetches into the unique copy and stops between files when aborted', async () => {
    mockRepo.insertPhoto.mockReset();
    mockRepo.patchPhoto.mockReset();
    mockFetch.mockClear();
    const c = new AbortController();
    mockFetch.mockImplementationOnce(async () => void c.abort());
    const s = await runImport({ label: 'card', entries: [] }, undefined, c.signal);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toMatchObject({ uri: 'file:///copy' });
    expect(s.imported).toBe(1);
  });

  it('queues each photo for Immich right after it is recorded', async () => {
    mockSettings.immich.mode = 'auto';
    const order: string[] = [];
    mockRepo.insertPhoto.mockImplementation(async (p: { fileName: string }) => void order.push(`insert ${p.fileName}`));
    (enqueue as jest.Mock).mockImplementation(async () => void order.push('enqueue'));
    await runImport({ label: 'card', entries: [] });
    expect(order).toEqual(['insert a.jpg', 'enqueue', 'insert a.arw', 'enqueue']);
    expect(kickQueue).toHaveBeenCalledTimes(2);
    mockSettings.immich.mode = 'off';
  });

  it('completes a camera thumbnail row instead of inserting a second one', async () => {
    mockRepo.insertPhoto.mockReset();
    mockRepo.patchPhoto.mockReset();
    mockFind.mockResolvedValue({ id: 'prev', localUri: null, immichAssetId: null });
    const s = await runImport({ label: 'card', entries: [] });
    expect(mockAdopt).toHaveBeenCalledTimes(2);
    expect(mockRepo.insertPhoto).not.toHaveBeenCalled();
    expect(s.imported).toBe(2);
    mockFind.mockResolvedValue(null);
  });
});
