import { Album, Asset, requestPermissionsAsync } from 'expo-media-library';

/** Saves a file to the iOS Photos library inside `albumName` (created on first use). Returns the asset id. */
export async function saveToPhotos(uri: string, albumName: string): Promise<string> {
  const perm = await requestPermissionsAsync(false);
  if (!perm.granted) throw new Error('Photos access denied');
  const album = await Album.get(albumName);
  const asset = await Asset.create(uri, album ?? undefined);
  if (!album) await Album.create(albumName, [asset]);
  return asset.id;
}
