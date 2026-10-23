import { connect, disconnect, joinCameraWifi, leaveCameraWifi, startCameraWifi, transaction } from 'camera-link';
import { getSettings } from '@/features/settings/settings';
import { closeCamera, connectCamera, connectedMode, NotPairedError, openSession, UnsupportedCameraError } from './session';
import { deviceInfoBytes, extInfoBytes } from './ptp.fixtures';

jest.mock('camera-link', () => ({
  connect: jest.fn(async () => undefined),
  disconnect: jest.fn(async () => undefined),
  transaction: jest.fn(),
  startCameraWifi: jest.fn(async () => ({ ssid: 'DIRECT-x', password: 'pw' })),
  joinCameraWifi: jest.fn(async () => '192.168.122.1'),
  leaveCameraWifi: jest.fn(async () => undefined),
}));
jest.mock('expo-network', () => ({ getNetworkStateAsync: jest.fn(async () => ({ type: 'WIFI' })), NetworkStateType: { WIFI: 'WIFI' } }));
jest.mock('@/features/immich/queue', () => ({ setCameraWifi: jest.fn() }));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: jest.fn(), deactivateKeepAwake: jest.fn() }));
jest.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: {} }));
jest.mock('@/features/settings/settings', () => ({ ensureCameraGuid: jest.fn(async () => 'g'.repeat(32)),
  getCameraCredentials: jest.fn(),
  getSettings: jest.fn(),
  useSettings: { getState: () => ({ update: jest.fn() }) },
}));

const reply = (code: number, data = new Uint8Array()) => ({ code, params: [], data });

describe('openSession', () => {
  it('runs the handshake in order, accepts 0x201E and retries 0x9202 while empty', async () => {
    let ext = 0;
    const tx = jest.fn(async (op: number, _params: number[]) => {
      if (op === 0x1001) return reply(0x2001, deviceInfoBytes({ serial: 'S1' }));
      if (op === 0x1002) return reply(0x201e);
      if (op === 0x9202) return reply(0x2001, ++ext < 3 ? extInfoBytes([], []) : extInfoBytes([1], [2]));
      return reply(0x2001);
    });
    expect(await openSession('pcRemote', tx, { retryDelayMs: 0 })).toEqual({ model: 'ILCE-6700', serial: 'S1' });
    expect(tx.mock.calls.map((c) => [c[0], ...c[1]])).toEqual([
      [0x1001], [0x1002, 1], [0x9201, 1, 0, 0], [0x9201, 2, 0, 0], [0x9202, 0x12c, 1], [0x9202, 0x12c, 1], [0x9202, 0x12c, 1], [0x9201, 3, 0, 0],
    ]);
  });

  it('gives up retrying after 20 attempts and still finishes', async () => {
    const tx = jest.fn(async (op: number, _params: number[]) => reply(0x2001, op === 0x1001 ? deviceInfoBytes() : op === 0x9202 ? extInfoBytes([], []) : undefined));
    await openSession('pcRemote', tx, { retryDelayMs: 0 });
    expect(tx.mock.calls.filter((c) => c[0] === 0x9202)).toHaveLength(20);
  });

  it('throws with the hex code on a non-OK reply and on unsupported cameras', async () => {
    const fail = jest.fn(async (op: number, _params: number[]) => (op === 0x9201 ? reply(0x2019) : reply(0x2001, deviceInfoBytes())));
    await expect(openSession('pcRemote', fail, { retryDelayMs: 0 })).rejects.toThrow(/0x9201.*0x2019/);
    await expect(openSession('pcRemote', async () => reply(0x2001, deviceInfoBytes({ vendorExtId: 6 })), { retryDelayMs: 0 })).rejects.toThrow(/content transfer/);
  });
});

const SMART_OPS = [0x1001, 0x9201, 0x9202, 0x923b, 0x923c, 0x923d];
const fast = { retryDelayMs: 0, transferWaitMs: 0 };

function smartTx(o: { controls?: number[]; failOp?: number; ops?: number[]; laterOps?: number[] } = {}) {
  let infos = 0;
  return jest.fn(async (op: number, _params: number[], _data?: Uint8Array) => {
    if (op === o.failOp) return reply(0x2019);
    if (op === 0x1001) return reply(0x2001, deviceInfoBytes({ ops: infos++ === 0 ? (o.ops ?? SMART_OPS) : (o.laterOps ?? o.ops ?? SMART_OPS) }));
    if (op === 0x9202) return reply(0x2001, extInfoBytes([1], o.controls ?? [0xd30f]));
    if (op === 0x9216) return { code: 0x2001, params: [310], data: new Uint8Array() };
    return reply(0x2001);
  });
}

describe('openSession smartphone', () => {
  it('runs the smartphone sequence incl. 0x9210 and the 0xD30F transfer mode', async () => {
    const tx = smartTx();
    await openSession('smartphone', tx, fast);
    expect(tx.mock.calls.map((c) => [c[0], ...c[1]])).toEqual([
      [0x1001], [0x9210, 1, 2], [0x9201, 1, 0, 0], [0x9201, 2, 0, 0], [0x9216], [0x9202, 0x12c, 1], [0x9201, 3, 0, 0], [0x9207, 0xd30f, 1], [0x1001],
    ]);
    expect(Array.from(tx.mock.calls[7][2]!)).toEqual([2, 0]);
  });

  it('skips transfer mode without 0xD30F', async () => {
    const tx = smartTx({ controls: [1] });
    await openSession('smartphone', tx, fast);
    expect(tx.mock.calls.some((c) => c[0] === 0x9207)).toBe(false);
  });

  it('closes the session and throws with the hex code on a non-OK step', async () => {
    const tx = smartTx({ failOp: 0x9216 });
    await expect(openSession('smartphone', tx, fast)).rejects.toThrow(/0x9216.*0x2019/);
    expect(tx.mock.calls.at(-1)![0]).toBe(0x1003);
  });

  it('throws UnsupportedCameraError when the content ops are missing', async () => {
    await expect(openSession('smartphone', smartTx({ laterOps: [0x1001, 0x9201, 0x9202] }), fast)).rejects.toBeInstanceOf(UnsupportedCameraError);
    await expect(openSession('smartphone', smartTx({ ops: [0x1001] }), fast)).rejects.toBeInstanceOf(UnsupportedCameraError);
  });
});

describe('connectCamera / closeCamera', () => {
  const settings = (camera: object) => (getSettings as jest.Mock).mockResolvedValue({ camera });

  it('smartphone: BLE wifi start, join, plain connect to the gateway, then the session', async () => {
    settings({ mode: 'smartphone', bleId: 'B1', model: 'ILCE-6700' });
    (transaction as jest.Mock).mockImplementation(smartTx({ controls: [1] }));
    const order: string[] = [];
    (startCameraWifi as jest.Mock).mockImplementationOnce(async () => (order.push('start'), { ssid: 'DIRECT-x', password: 'pw' }));
    (joinCameraWifi as jest.Mock).mockImplementationOnce(async () => (order.push('join'), '192.168.122.1'));
    (connect as jest.Mock).mockImplementationOnce(async () => void order.push('connect'));
    expect((await connectCamera()).model).toBe('ILCE-6700');
    expect(order).toEqual(['start', 'join', 'connect']);
    expect(startCameraWifi).toHaveBeenCalledWith('B1');
    expect(joinCameraWifi).toHaveBeenCalledWith('DIRECT-x', 'pw');
    expect(connect).toHaveBeenCalledWith('192.168.122.1', { kind: 'plain', guid: 'g'.repeat(32) }, 'Umbra');
  });

  it('home network first: no camera Wi-Fi when the camera answers there', async () => {
    settings({ mode: 'smartphone', bleId: 'B1', host: '192.168.1.50', auth: 'plain', model: 'ILCE-6700' });
    (transaction as jest.Mock).mockImplementation(smartTx({ controls: [1] }));
    (startCameraWifi as jest.Mock).mockClear();
    await connectCamera();
    expect(connect).toHaveBeenLastCalledWith('192.168.1.50', { kind: 'plain', guid: 'g'.repeat(32) }, 'Umbra');
    expect(startCameraWifi).not.toHaveBeenCalled();
    expect(connectedMode()).toBe('pcRemote');
    await closeCamera();
    expect(connectedMode()).toBeNull();
  });

  it('falls back to the camera Wi-Fi when the home network does not reach the camera', async () => {
    settings({ mode: 'pcRemote', bleId: 'B1', host: '192.168.1.50', auth: 'plain', model: 'ILCE-6700' });
    (connect as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('unreachable'), { code: 'ERR_IO' }));
    (transaction as jest.Mock).mockImplementation(smartTx({ controls: [1] }));
    await connectCamera();
    expect(joinCameraWifi).toHaveBeenCalledWith('DIRECT-x', 'pw');
    expect(connectedMode()).toBe('smartphone');
    await closeCamera(jest.fn(async () => reply(0x2001)));
  });

  it('homeOnly never uses the camera Wi-Fi, even with a BLE pairing', async () => {
    settings({ mode: 'pcRemote', bleId: 'B1', host: '192.168.1.50', auth: 'plain' });
    (connect as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('unreachable'), { code: 'ERR_IO' }));
    (startCameraWifi as jest.Mock).mockClear();
    await expect(connectCamera({ homeOnly: true })).rejects.toThrow('unreachable');
    expect(startCameraWifi).not.toHaveBeenCalled();
  });

  it('never falls back on a host key mismatch', async () => {
    settings({ mode: 'pcRemote', bleId: 'B1', host: '192.168.1.50', auth: 'plain' });
    (connect as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('mismatch'), { code: 'ERR_HOSTKEY' }));
    (startCameraWifi as jest.Mock).mockClear();
    await expect(connectCamera()).rejects.toThrow('mismatch');
    expect(startCameraWifi).not.toHaveBeenCalled();
  });

  it('smartphone without bleId throws NotPairedError', async () => {
    settings({ mode: 'smartphone', bleId: '' });
    await expect(connectCamera()).rejects.toBeInstanceOf(NotPairedError);
  });

  it('closeCamera leaves transfer, ends the direct connection, disconnects and leaves the Wi-Fi', async () => {
    settings({ mode: 'smartphone', bleId: 'B1', model: 'ILCE-6700' });
    (transaction as jest.Mock).mockImplementation(smartTx());
    await connectCamera(); // enters transfer mode, remembers the ssid
    const tx = jest.fn(async () => reply(0x2001));
    (disconnect as jest.Mock).mockClear();
    (leaveCameraWifi as jest.Mock).mockClear();
    await closeCamera(tx);
    expect(tx.mock.calls.map((c: any[]) => [c[0], ...c[1], ...c[2]])).toEqual([
      [0x9207, 0xd30f, 1, 1, 0], [0x9207, 0xd308, 1, 2, 0], [0x9207, 0xd308, 1, 1, 0],
    ]);
    expect(disconnect).toHaveBeenCalled();
    expect(leaveCameraWifi).toHaveBeenCalledWith('DIRECT-x');
  });
});
