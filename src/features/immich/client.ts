// Based on the Immich OpenAPI spec (main branch, 3.3.0-rc.0, fetched 2026-10-23); endpoints used have been stable since v1.1xx.
import { File, UploadType } from 'expo-file-system';
import { getApiKey, getSettings } from '@/features/settings/settings';

export const DEVICE_ID = 'umbra-ios';

export type ImmichAsset = { id: string; checksum: string; originalFileName: string; isTrashed: boolean };
export type ImmichAlbum = { id: string; albumName: string };
export type ImmichSearchAsset = ImmichAsset & {
  type: string;
  fileCreatedAt: string;
  fileModifiedAt: string;
  localDateTime: string;
  width?: number | null;
  height?: number | null;
  exifInfo?: {
    exifImageWidth?: number | null; exifImageHeight?: number | null; fileSizeInByte?: number | null; make?: string | null; model?: string | null;
    lensModel?: string | null; iso?: number | null; fNumber?: number | null; exposureTime?: string | null; focalLength?: number | null;
    latitude?: number | null; longitude?: number | null; rating?: number | null;
  };
};

/** `photos.example.com/api/` -> `https://photos.example.com` */
export function normalizeBaseUrl(url: string): string {
  let u = url.trim().replace(/\/+$/, '').replace(/\/api$/i, '').replace(/\/+$/, '');
  if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
  return u;
}

export class ImmichError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export function createClient(baseUrl: string, apiKey: string) {
  const base = normalizeBaseUrl(baseUrl);
  const headers = { 'x-api-key': apiKey, Accept: 'application/json' };

  async function json<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
    const res = await fetch(`${base}/api${path}`, {
      ...init,
      headers: { ...(auth ? headers : { Accept: 'application/json' }), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (!res.ok) throw new ImmichError(`Immich ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`, res.status);
    return res.json() as Promise<T>;
  }

  return {
    /** No auth needed; proves the URL points at an Immich server. */
    ping: () => json<{ major: number; minor: number; patch: number }>('/server/version', {}, false),
    /** Proves the API key works. */
    validateKey: () => json<{ id: string; email: string; name: string }>('/users/me'),
    getAsset: (id: string) => json<ImmichAsset>(`/assets/${id}`),

    async uploadAsset(a: { file: File; deviceAssetId: string; fileCreatedAt: string; fileModifiedAt: string; sha1: string; mimeType?: string }) {
      const res = await a.file.upload(`${base}/api/assets`, {
        httpMethod: 'POST',
        uploadType: UploadType.MULTIPART,
        fieldName: 'assetData',
        mimeType: a.mimeType,
        headers: { ...headers, 'x-immich-checksum': a.sha1 },
        parameters: { deviceAssetId: a.deviceAssetId, deviceId: DEVICE_ID, fileCreatedAt: a.fileCreatedAt, fileModifiedAt: a.fileModifiedAt },
      });
      // 201 = created, 200 = duplicate of an existing asset (id is the existing one)
      if (res.status !== 200 && res.status !== 201) throw new ImmichError(`Immich upload ${res.status}: ${res.body.slice(0, 200)}`, res.status);
      return JSON.parse(res.body) as { id: string; status: 'created' | 'duplicate' };
    },

    /**
     * All pages of a metadata search.
     * ponytail: uses the v1-v3 fields (`takenAfter`, `model`, `page`, ...), deprecated since 3.2 in favour of
     * `filter`/`cursor`; switch before Immich 4 drops them.
     */
    async search(query: Record<string, unknown>, signal?: AbortSignal) {
      type Page = { assets: { items: ImmichSearchAsset[]; nextPage: string | null } };
      const items: ImmichSearchAsset[] = [];
      for (let page: number | null = 1; page; ) {
        const res: Page = await json<Page>('/search/metadata', { method: 'POST', signal, body: JSON.stringify({ ...query, page, size: 1000 }) });
        items.push(...res.assets.items);
        page = res.assets.nextPage ? Number(res.assets.nextPage) : null;
      }
      return items;
    },

    async downloadThumbnail(id: string, size: 'thumbnail' | 'preview', dest: File) {
      await File.downloadFileAsync(`${base}/api/assets/${id}/thumbnail?size=${size}`, dest, { headers, idempotent: true });
    },

    async downloadOriginal(id: string, dest: File) {
      await File.downloadFileAsync(`${base}/api/assets/${id}/original`, dest, { headers, idempotent: true });
    },

    /** `name` is an exact-match filter on newer servers; filtered again client-side for older ones. */
    async findAlbum(name: string) {
      const albums = await json<ImmichAlbum[]>(`/albums?name=${encodeURIComponent(name)}`);
      return albums.find((a) => a.albumName === name) ?? null;
    },
    createAlbum: (name: string) => json<ImmichAlbum>('/albums', { method: 'POST', body: JSON.stringify({ albumName: name }) }),
    async addToAlbum(albumId: string, assetIds: string[]) {
      const res = await json<{ id: string; success: boolean; error?: string }[]>(`/albums/${albumId}/assets`, {
        method: 'PUT',
        body: JSON.stringify({ ids: assetIds }),
      });
      const bad = res.find((r) => !r.success && r.error !== 'duplicate');
      if (bad) throw new ImmichError(`Immich could not add asset to album: ${bad.error}`);
    },
  };
}

export type ImmichClient = ReturnType<typeof createClient>;

/** Client from saved settings + keychain; throws if Immich isn't configured. */
export async function getClient(): Promise<ImmichClient> {
  const { immich } = await getSettings();
  const key = await getApiKey();
  if (!immich.url || !key) throw new ImmichError('Immich is not configured');
  return createClient(immich.url, key);
}
