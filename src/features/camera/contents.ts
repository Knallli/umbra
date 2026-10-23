import { transaction, type PtpReply } from 'camera-link';
import type { PhotoKind } from '@/lib/db';
import { kindOf } from '@/features/import/scan';
import { ByteReader, hex, Op, Rc } from './ptp';

export type CameraFile = { fileId: number; path: string; name: string; folder: string; format: number; kind?: PhotoKind; size: number; modified: number };
export type CameraContent = { contentId: number; createdUtc: number; files: CameraFile[] };

export type Tx = (op: number, params: number[], dataOut?: Uint8Array) => Promise<PtpReply>;

/** The card is menu/playback-locked or being written; the session stays usable. */
export class CameraBusyError extends Error {
  constructor(code: number) {
    super(`Camera busy (${hex(code)})`);
    this.name = 'CameraBusyError';
  }
}

const SLOT = 1;
const PAGE = 100;
const TYPE_MOVIE = 4;
const HEADER = 0x90;

export type RawFile = { fileId: number; path: string; format: number; size: number };
export type RawContent = { type: number; contentId: number; createdUtc: number; modifiedUtc: number; files: RawFile[] };

/** PTPIP.md §4, 0x923C page. */
export function parseContentsPage(bytes: Uint8Array): RawContent[] {
  const r = new ByteReader(bytes);
  r.skip(HEADER);
  const count = r.u32();
  const out: RawContent[] = [];
  for (let i = 0; i < count; i++) {
    const [type, contentId] = [r.u32(), r.u32()];
    r.skip(5 * 4); // dirNumber, fileNumber, groupType, groupId, representative
    const [createdUtc, modifiedUtc] = [r.u64(), r.u64()];
    r.skip(2 * 8 + 3 * 4); // local times, rating, protected, dummy
    r.skip(r.u32()); // shot mark
    const files: RawFile[] = [];
    for (let n = r.u32(); n > 0; n--) {
      const fileId = r.u16();
      r.skip(2);
      const path = String.fromCharCode(...r.bytesOf(r.u32())).replace(/\0+$/, '');
      const format = r.u32();
      const size = r.u64();
      r.skip(32); // UMID
      for (const block of [8, 0x4c, 0x10]) if (r.u32() !== 0) r.skip(block); // image, video, audio params
      files.push({ fileId, path, format, size });
    }
    out.push({ type, contentId, createdUtc, modifiedUtc, files });
  }
  return out;
}

/** Drops movies and files Umbra cannot import; null when nothing is left. */
export function toCameraContent(c: RawContent): CameraContent | null {
  if (c.type === TYPE_MOVIE) return null;
  const files: CameraFile[] = [];
  for (const f of c.files) {
    const parts = f.path.split('/');
    const name = parts[parts.length - 1];
    const kind = kindOf(name);
    if (kind) files.push({ fileId: f.fileId, path: f.path, name, folder: parts[parts.length - 2] ?? '', format: f.format, kind, size: f.size, modified: c.modifiedUtc });
  }
  return files.length ? { contentId: c.contentId, createdUtc: c.createdUtc, files } : null;
}

const split64 = (n: number) => [n % 2 ** 32, Math.floor(n / 2 ** 32)];
const isBusy = (code: number) => code === Rc.OperationNotSupported || code === Rc.DeviceBusy;

/** PTPIP.md §4 hard rules: 0x923B first, 0x923C only when the card has shots, exact params. */
export async function listContents(tx: Tx = transaction): Promise<CameraContent[]> {
  const dates = await tx(Op.GetCapturedDateList, [SLOT]);
  if (dates.code === Rc.InvalidParameter || dates.code === Rc.StoreNotAvailable) return []; // no card
  if (isBusy(dates.code)) throw new CameraBusyError(dates.code);
  if (dates.code !== Rc.OK) throw new Error(`GetCapturedDateList failed (${hex(dates.code)})`);
  if (new ByteReader(dates.data).u32() === 0) return []; // never send 0x923C on an empty slot

  const seen = new Set<number>();
  const out: CameraContent[] = [];
  let cursor = 0;
  for (;;) {
    const [lo, hi] = split64(cursor);
    const page = await tx(Op.GetContentsInfoList, [lo, hi, PAGE, SLOT, 0]);
    if (isBusy(page.code)) throw new CameraBusyError(page.code);
    if (page.code !== Rc.OK) throw new Error(`GetContentsInfoList failed (${hex(page.code)})`);
    const raw = parseContentsPage(page.data);
    for (const c of raw) {
      if (seen.has(c.contentId)) continue;
      seen.add(c.contentId);
      const content = toCameraContent(c);
      if (content) out.push(content);
    }
    if (raw.length < PAGE) return out;
    const next = raw[raw.length - 1].createdUtc;
    if (next <= cursor) throw new Error('Camera contents cursor did not advance');
    cursor = next;
  }
}
