import { storageLabel, storageNeedsBadge, storageOf } from './storage';

const base = { localUri: null, photosAssetId: null, immichAssetId: null, cameraSeenAt: null };

describe('storageOf / storageLabel', () => {
  it('derives the places from the row', () => {
    expect(storageOf({ ...base, localUri: 'file:///a', immichAssetId: 'x', cameraSeenAt: 5, photosAssetId: 'p' })).toEqual({
      camera: true, iphone: true, photos: true, cloud: true,
    });
    expect(storageOf(base)).toEqual({ camera: false, iphone: false, photos: false, cloud: false });
  });

  it.each([
    [{ cameraSeenAt: 1 }, 'Nur Kamera'],
    [{ localUri: 'file:///a' }, 'Nur iPhone'],
    [{ immichAssetId: 'x' }, 'Nur Cloud'],
    [{ localUri: 'file:///a', immichAssetId: 'x' }, 'iPhone + Cloud'],
    [{ localUri: 'file:///a', cameraSeenAt: 1 }, 'Kamera + iPhone'],
    [{ immichAssetId: 'x', cameraSeenAt: 1 }, 'Kamera + Cloud'],
    [{ localUri: 'file:///a', immichAssetId: 'x', cameraSeenAt: 1 }, 'Überall'],
  ])('labels %j as %s', (patch, label) => {
    expect(storageLabel(storageOf({ ...base, ...patch }))).toBe(label);
  });

  it('flags only photos without an original on the iPhone', () => {
    expect(storageNeedsBadge(storageOf({ ...base, localUri: 'file:///a', immichAssetId: 'x' }))).toBe(false);
    expect(storageNeedsBadge(storageOf({ ...base, cameraSeenAt: 1 }))).toBe(true);
    expect(storageNeedsBadge(storageOf({ ...base, immichAssetId: 'x' }))).toBe(true);
  });
});
