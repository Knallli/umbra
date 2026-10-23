/** Test-only encoders for the PTP datasets, mirroring PTPIP.md §3/§4. */
export class ByteWriter {
  private out: number[] = [];
  u8(v: number) { this.out.push(v & 0xff); return this; }
  u16(v: number) { return this.u8(v).u8(v >> 8); }
  u32(v: number) { return this.u16(v & 0xffff).u16(Math.floor(v / 65536) & 0xffff); }
  i32(v: number) { return this.u32(v >>> 0); }
  u64(v: number) { return this.u32(v % 2 ** 32).u32(Math.floor(v / 2 ** 32)); }
  raw(b: ArrayLike<number>) { this.out.push(...Array.from(b)); return this; }
  zeros(n: number) { return this.raw(new Array(n).fill(0)); }
  string(s: string) {
    if (!s) return this.u8(0);
    this.u8(s.length + 1);
    for (const ch of s) this.u16(ch.charCodeAt(0));
    return this.u16(0);
  }
  array16(a: number[]) { this.u32(a.length); a.forEach((v) => this.u16(v)); return this; }
  done() { return new Uint8Array(this.out); }
}

export function deviceInfoBytes(o: { vendorExtId?: number; ops?: number[]; model?: string; serial?: string } = {}) {
  const w = new ByteWriter().u16(100).u32(o.vendorExtId ?? 0x11).u16(100).string('sony.net/SDIO').u16(0);
  w.array16(o.ops ?? [0x1001, 0x1002, 0x923b, 0x923c, 0x923d]).array16([0xc240]).array16([0xd2c1]).array16([]).array16([0x3801]);
  return w.string('Sony Corporation').string(o.model ?? 'ILCE-6700').string('2.00').string(o.serial ?? '12345').done();
}

export function extInfoBytes(props: number[], controls: number[]) {
  return new ByteWriter().u16(0x12c).array16(props).array16(controls).done();
}

export type FixtureFile = { fileId: number; path: string; format: number; size: number; image?: boolean; video?: boolean; audio?: boolean };
export type FixtureContent = { type?: number; contentId: number; createdUtc: number; modifiedUtc?: number; files: FixtureFile[] };

export function contentsPageBytes(contents: FixtureContent[]) {
  const w = new ByteWriter().u32(100).u64(1).zeros(0x90 - 12).u32(contents.length);
  for (const c of contents) {
    w.u32(c.type ?? 1).u32(c.contentId).u32(100).u32(1).u32(0).u32(0).u32(0);
    w.u64(c.createdUtc).u64(c.modifiedUtc ?? c.createdUtc).u64(c.createdUtc).u64(c.modifiedUtc ?? c.createdUtc);
    w.i32(-1).u32(0).u32(0).u32(3).raw([1, 2, 3]).u32(c.files.length);
    for (const f of c.files) {
      w.u16(f.fileId).u16(0).u32(f.path.length + 1);
      for (const ch of f.path) w.u8(ch.charCodeAt(0));
      w.u8(0).u32(f.format).u64(f.size).zeros(32);
      if (f.image) w.u32(1).u32(6000).u32(4000); else w.u32(0);
      if (f.video) w.u32(1).zeros(0x4c); else w.u32(0);
      if (f.audio) w.u32(1).zeros(0x10); else w.u32(0);
    }
  }
  return w.done();
}

export const datesBytes = (n: number) => {
  const w = new ByteWriter().u32(n);
  for (let i = 0; i < n; i++) w.u64(i);
  return w.done();
};
