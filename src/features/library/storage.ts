import de from '@/i18n/de';
import type { Photo } from '@/lib/db';

/** Where a photo's original lives. `photos` is the iOS Photos copy and does not count as a place of its own in the label. */
export type Storage = { camera: boolean; iphone: boolean; photos: boolean; cloud: boolean };

export const storageOf = (p: Pick<Photo, 'localUri' | 'photosAssetId' | 'immichAssetId' | 'cameraSeenAt'>): Storage => ({
  camera: p.cameraSeenAt !== null,
  iphone: p.localUri !== null,
  photos: p.photosAssetId !== null,
  cloud: p.immichAssetId !== null,
});

/** "Nur Kamera", "iPhone + Cloud", "Überall", ... */
export function storageLabel(s: Storage): string {
  const places = ([[s.camera, de.storage.camera], [s.iphone, de.storage.iphone], [s.cloud, de.storage.cloud]] as const).flatMap(([on, name]) => (on ? [name] : []));
  if (places.length === 3) return de.storage.everywhere;
  if (places.length === 0) return s.photos ? de.storage.onlyPhotos : de.storage.none;
  return places.length === 1 ? de.storage.only(places[0]) : places.join(' + ');
}

/** The grid flags only photos whose original is not on the iPhone (they cannot be edited or exported offline); the detail view shows the rest. */
export const storageNeedsBadge = (s: Storage) => !s.iphone;
