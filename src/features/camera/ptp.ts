/** Little-endian reader over a PTP dataset. Throws on overrun so truncated replies never parse as garbage. */
export class ByteReader {
  private view: DataView;
  pos = 0;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining() {
    return this.bytes.length - this.pos;
  }

  private take(n: number) {
    if (n < 0 || this.pos + n > this.bytes.length) throw new Error(`PTP data truncated at ${this.pos} (+${n} of ${this.bytes.length})`);
    const at = this.pos;
    this.pos += n;
    return at;
  }

  u8() {
    return this.view.getUint8(this.take(1));
  }
  u16() {
    return this.view.getUint16(this.take(2), true);
  }
  u32() {
    return this.view.getUint32(this.take(4), true);
  }
  i32() {
    return this.view.getInt32(this.take(4), true);
  }
  /** As a JS number: exact below 2^53, which covers ms timestamps and file sizes. */
  u64() {
    const lo = this.u32();
    return this.u32() * 2 ** 32 + lo;
  }
  bytesOf(n: number) {
    const at = this.take(n);
    return this.bytes.subarray(at, at + n);
  }
  skip(n: number) {
    this.take(n);
  }
  /** `u8 count incl. NUL` + UCS-2LE. */
  string() {
    const n = this.u8();
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u16());
    return s.endsWith('\0') ? s.slice(0, -1) : s;
  }
  array16() {
    const n = this.u32();
    if (n * 2 > this.remaining) throw new Error(`PTP array of ${n} exceeds data`);
    return Array.from({ length: n }, () => this.u16());
  }
}

export const Op = {
  GetDeviceInfo: 0x1001,
  OpenSession: 0x1002,
  CloseSession: 0x1003,
  SdioControlDevice: 0x9207,
  SdioConnect: 0x9201,
  SdioOpenSession: 0x9210,
  SdioGetVendorCodeVersion: 0x9216,
  SdioGetExtDeviceInfo: 0x9202,
  GetCapturedDateList: 0x923b,
  GetContentsInfoList: 0x923c,
  GetContentsData: 0x923d,
  GetContentsCompressedData: 0x923e,
} as const;

export const Rc = {
  OK: 0x2001,
  OperationNotSupported: 0x2005,
  StoreNotAvailable: 0x2013,
  DeviceBusy: 0x2019,
  InvalidParameter: 0x201d,
  SessionAlreadyOpen: 0x201e,
} as const;

export const hex = (n: number) => `0x${n.toString(16).toUpperCase()}`;

export type DeviceInfo = {
  standardVersion: number;
  vendorExtId: number;
  vendorExtVersion: number;
  vendorExtDesc: string;
  functionalMode: number;
  operations: number[];
  events: number[];
  properties: number[];
  captureFormats: number[];
  imageFormats: number[];
  manufacturer: string;
  model: string;
  deviceVersion: string;
  serial: string;
};

/** PTPIP.md §3, GetDeviceInfo dataset. */
export function parseDeviceInfo(bytes: Uint8Array): DeviceInfo {
  const r = new ByteReader(bytes);
  const standardVersion = r.u16();
  const vendorExtId = r.u32();
  const vendorExtVersion = r.u16();
  const vendorExtDesc = r.string();
  const functionalMode = r.u16();
  const [operations, events, properties, captureFormats, imageFormats] = [0, 1, 2, 3, 4].map(() => r.array16());
  const manufacturer = r.string();
  const model = r.string();
  const deviceVersion = r.string();
  const serial = r.string();
  return {
    standardVersion, vendorExtId, vendorExtVersion, vendorExtDesc, functionalMode,
    operations, events, properties, captureFormats, imageFormats, manufacturer, model, deviceVersion, serial,
  };
}

export type ExtDeviceInfo = { version: number; props: number[]; controls: number[] };

/** Reply data of 0x9202. */
export function parseExtDeviceInfo(bytes: Uint8Array): ExtDeviceInfo {
  const r = new ByteReader(bytes);
  const version = r.u16();
  const props = r.array16();
  const controls = r.array16();
  return { version, props, controls };
}

const SONY_VENDOR_EXT = 0x11;

export const supportsContentTransfer = (info: DeviceInfo) =>
  info.vendorExtId === SONY_VENDOR_EXT &&
  [Op.GetCapturedDateList, Op.GetContentsInfoList, Op.GetContentsData].every((op) => info.operations.includes(op));

/** PTPIP.md §5: Alpha-GPS uses 512 KiB in smartphone mode. */
export const downloadChunkSize = (mode: 'smartphone' | 'pcRemote') => (mode === 'smartphone' ? 512 * 1024 : 4 * 1024 * 1024);
