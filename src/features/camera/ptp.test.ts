import { ByteReader, parseDeviceInfo, parseExtDeviceInfo, supportsContentTransfer } from './ptp';
import { ByteWriter, deviceInfoBytes, extInfoBytes } from './ptp.fixtures';

describe('ByteReader', () => {
  it('reads little-endian integers incl. u64 and i32', () => {
    const b = new ByteWriter().u8(1).u16(0x0203).u32(0x04050607).u64(1_700_000_000_123).i32(-5).done();
    const r = new ByteReader(b);
    expect([r.u8(), r.u16(), r.u32(), r.u64(), r.i32()]).toEqual([1, 0x0203, 0x04050607, 1_700_000_000_123, -5]);
    expect(r.remaining).toBe(0);
  });

  it('reads PTP strings, empty strings and respects subarray offsets', () => {
    const b = new ByteWriter().u8(9).string('ILCE-6700').string('').u8(7).done();
    const r = new ByteReader(b.subarray(1));
    expect(r.string()).toBe('ILCE-6700');
    expect(r.string()).toBe('');
    expect(r.u8()).toBe(7);
  });

  it('throws on overrun and oversized arrays', () => {
    expect(() => new ByteReader(new Uint8Array(3)).u32()).toThrow(/truncated/);
    expect(() => new ByteReader(new ByteWriter().u32(1000).done()).array16()).toThrow(/exceeds/);
  });
});

describe('device info', () => {
  it('parses the GetDeviceInfo dataset', () => {
    const info = parseDeviceInfo(deviceInfoBytes({ serial: 'SN1' }));
    expect(info).toMatchObject({ vendorExtId: 0x11, manufacturer: 'Sony Corporation', model: 'ILCE-6700', deviceVersion: '2.00', serial: 'SN1' });
    expect(info.operations).toEqual([0x1001, 0x1002, 0x923b, 0x923c, 0x923d]);
    expect(info.imageFormats).toEqual([0x3801]);
    expect(supportsContentTransfer(info)).toBe(true);
  });

  it('rejects other vendors and missing ops', () => {
    expect(supportsContentTransfer(parseDeviceInfo(deviceInfoBytes({ vendorExtId: 6 })))).toBe(false);
    expect(supportsContentTransfer(parseDeviceInfo(deviceInfoBytes({ ops: [0x923b, 0x923c] })))).toBe(false);
  });

  it('parses the extended device info', () => {
    expect(parseExtDeviceInfo(extInfoBytes([1, 2, 3], [4, 5]))).toEqual({ version: 0x12c, props: [1, 2, 3], controls: [4, 5] });
  });
});
