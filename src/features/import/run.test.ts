import { runImport } from './run';

const mockRemove = jest.fn();

jest.mock('expo-file-system', () => ({ Directory: class {}, File: class { uri = 'file:///x'; } }));
jest.mock('image-engine', () => ({ readMetadata: jest.fn(async () => ({ width: 1, height: 1 })), render: jest.fn(async () => 'file:///t.jpg') }));
jest.mock('@/features/immich/queue', () => ({ enqueue: jest.fn(), kickQueue: jest.fn() }));
jest.mock('@/features/settings/settings', () => ({ getSettings: async () => ({ saveToPhotos: false, immich: { mode: 'off' } }) }));
jest.mock('@/lib/db', () => ({ newId: () => 'id' }));
jest.mock('@/lib/fs', () => ({
  docDir: () => 'd',
  ensureDir: () => 'dir',
  removeFile: (u: string) => mockRemove(u),
  uniqueFile: () => ({ uri: 'file:///copy', size: 3, digest: async () => 'sha' }),
}));
jest.mock('@/lib/photos', () => ({ saveToPhotos: jest.fn() }));
jest.mock('./scan', () => ({ scanDirectory: () => [] }));
jest.mock('./plan', () => ({ planImport: () => ({ toImport: [mockJpg, mockRaw], duplicates: [], pairs: [[mockRaw, mockJpg]] }) }));
const mockJpg = { name: 'a.jpg', size: 3, mtime: 1, kind: 'jpeg', file: { copy: async () => undefined } };
const mockRaw = { name: 'a.arw', size: 3, mtime: 1, kind: 'raw', file: { copy: async () => undefined } };
const mockRepo = { insertPhoto: jest.fn(), patchPhoto: jest.fn() };
jest.mock('@/features/library/repo', () => ({
  createSession: async () => 's',
  existingKeys: async () => new Set(),
  finishSession: jest.fn(),
  insertPhoto: (...a: unknown[]) => mockRepo.insertPhoto(...a),
  patchPhoto: (...a: unknown[]) => mockRepo.patchPhoto(...a),
}));

describe('runImport', () => {
  it('keeps the copied original when a step after insertPhoto fails', async () => {
    mockRepo.patchPhoto.mockRejectedValue(new Error('db busy'));
    const s = await runImport({ name: 'card' } as never);
    expect(s.imported).toBe(2);
    expect(s.failed).toEqual([]);
    expect(s.warnings).toEqual([{ name: 'a.arw', error: 'db busy' }]);
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('removes the copy when the row was never inserted', async () => {
    mockRepo.insertPhoto.mockRejectedValue(new Error('disk full'));
    const s = await runImport({ name: 'card' } as never);
    expect(s.failed).toHaveLength(2);
    expect(mockRemove).toHaveBeenCalledWith('file:///copy');
  });
});
