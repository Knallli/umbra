import { connect, disconnect, joinCameraWifi, leaveCameraWifi, startCameraWifi, transaction, type PtpReply, type Transport } from 'camera-link';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Directory, File, Paths } from 'expo-file-system';
import { getNetworkStateAsync, NetworkStateType } from 'expo-network';
import { setCameraWifi } from '@/features/immich/queue';
import { ensureCameraGuid, getCameraCredentials, getSettings, useSettings, type Settings } from '@/features/settings/settings';
import { ensureDir } from '@/lib/fs';
import { CameraBusyError, type CameraContent, type CameraFile, type Tx } from './contents';
import { downloadChunkSize, hex, Op, parseDeviceInfo, parseExtDeviceInfo, Rc, supportsContentTransfer } from './ptp';

const FRIENDLY_NAME = 'Umbra';
const SLOT = 1;
const EXT_RETRIES = 20;

async function ok(tx: Tx, op: number, params: number[], accept: number[] = [Rc.OK], dataOut?: Uint8Array): Promise<PtpReply> {
  const reply = await (dataOut ? tx(op, params, dataOut) : tx(op, params));
  if (!accept.includes(reply.code)) throw new Error(`Camera op ${hex(op)} failed (${hex(reply.code)})`);
  return reply;
}

export { downloadChunkSize };

export type CameraMode = 'smartphone' | 'pcRemote';

export class NotPairedError extends Error {
  constructor() {
    super('No camera paired');
    this.name = 'NotPairedError';
  }
}

/** Thrown in smartphone mode when the camera lacks the content-transfer ops; the UI points to PC Remote. */
export class UnsupportedCameraError extends Error {
  constructor(detail: string) {
    super(`Camera unsupported in smartphone mode: ${detail}`);
    this.name = 'UnsupportedCameraError';
  }
}

const TRANSFER_MODE = 0xd30f;
const END_DIRECT = 0xd308;
const bytes = (...b: number[]) => new Uint8Array(b);

let inTransfer = false;
let cameraSsid = '';
let activeMode: CameraMode | null = null;

/** Mode of the open connection (home network or camera Wi-Fi); null when closed. */
export const connectedMode = () => activeMode;

const HOME_TIMEOUT_MS = 5000;

async function control(tx: Tx, prop: number, data: Uint8Array) {
  return ok(tx, Op.SdioControlDevice, [prop, 1], [Rc.OK], data);
}

type SessionOpts = { retryDelayMs?: number; transferWaitMs?: number };

async function waitExt(tx: Tx, retryDelayMs: number) {
  let ext = { version: 0, props: [] as number[], controls: [] as number[] };
  for (let i = 0; i < EXT_RETRIES; i++) {
    ext = parseExtDeviceInfo((await ok(tx, Op.SdioGetExtDeviceInfo, [0x12c, 1])).data);
    if (ext.props.length || ext.controls.length) break;
    await new Promise((r) => setTimeout(r, retryDelayMs));
  }
  return ext;
}

async function openSmartphone(tx: Tx, { retryDelayMs = 100, transferWaitMs = 3000 }: SessionOpts) {
  const first = parseDeviceInfo((await ok(tx, Op.GetDeviceInfo, [])).data);
  if (![Op.SdioConnect, Op.SdioGetExtDeviceInfo].every((op) => first.operations.includes(op))) throw new UnsupportedCameraError('SDIO ops missing');
  try {
    await ok(tx, Op.SdioOpenSession, [1, 2]);
    await ok(tx, Op.SdioConnect, [1, 0, 0]);
    await ok(tx, Op.SdioConnect, [2, 0, 0]);
    await ok(tx, Op.SdioGetVendorCodeVersion, []); // reply param[0] is the vendor version (a6700: 310); not needed afterwards
    const ext = await waitExt(tx, retryDelayMs);
    await ok(tx, Op.SdioConnect, [3, 0, 0]);
    if (ext.controls.includes(TRANSFER_MODE)) {
      await control(tx, TRANSFER_MODE, bytes(2, 0));
      inTransfer = true;
      await new Promise((r) => setTimeout(r, transferWaitMs)); // result event is not observable here; proceed either way
    }
    const info = parseDeviceInfo((await ok(tx, Op.GetDeviceInfo, [])).data);
    if (!supportsContentTransfer(info)) throw new UnsupportedCameraError('content transfer ops missing');
    return info;
  } catch (e) {
    inTransfer = false;
    await tx(Op.CloseSession, []).catch(() => undefined);
    throw e;
  }
}

/** PTPIP.md §3 handshake per mode. Never sends 0x9212 (it locks the camera UI). */
export async function openSession(
  mode: CameraMode,
  tx: Tx = transaction,
  opts: SessionOpts = {},
): Promise<{ model: string; serial: string }> {
  if (mode === 'smartphone') {
    const info = await openSmartphone(tx, opts);
    return { model: info.model, serial: info.serial };
  }
  const info = parseDeviceInfo((await ok(tx, Op.GetDeviceInfo, [])).data);
  if (!supportsContentTransfer(info)) throw new Error('Camera does not support content transfer');
  await ok(tx, Op.OpenSession, [1], [Rc.OK, Rc.SessionAlreadyOpen]);
  await ok(tx, Op.SdioConnect, [1, 0, 0]);
  await ok(tx, Op.SdioConnect, [2, 0, 0]);
  await waitExt(tx, opts.retryDelayMs ?? 100);
  await ok(tx, Op.SdioConnect, [3, 0, 0]);
  return { model: info.model, serial: info.serial };
}

// Connect and close run one after another, so a close issued mid-connect (screen left, retry) still tears
// down whatever that connect ends up opening, and never hits a newer connection.
let chain: Promise<unknown> = Promise.resolve();
let connecting = false;
let closing = false; // closeCamera during the home attempt: do not fall back to the camera Wi-Fi
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

/**
 * Tries the home network (PC Remote) first when a host is set up, so the phone stays online for Immich;
 * falls back to the camera's own Wi-Fi only when the camera is unreachable there. Remembers a changed model.
 * `homeOnly` (PC Remote setup test) never uses the camera Wi-Fi, so a wrong host cannot look like success.
 */
export function connectCamera({ homeOnly = false }: { homeOnly?: boolean } = {}): Promise<{ model: string; serial: string }> {
  return serial(async () => {
    connecting = true;
    closing = false;
    try {
      return await connectNow(homeOnly);
    } finally {
      connecting = false;
    }
  });
}

async function connectNow(homeOnly: boolean): Promise<{ model: string; serial: string }> {
  const { camera } = await getSettings();
  let result: { model: string; serial: string } | undefined;
  if (camera.host && (!camera.bleId || (await getNetworkStateAsync()).type === NetworkStateType.WIFI)) {
    result = await connectHome(camera).catch((e) => {
      // only "not there" falls back; a host key or login error must reach the user
      if (!homeOnly && !closing && camera.bleId && ['ERR_TIMEOUT', 'ERR_IO'].includes((e as { code?: string }).code ?? '')) return undefined;
      throw e;
    });
  }
  if (homeOnly && !result) throw Object.assign(new Error('Camera not reachable on this network'), { code: 'ERR_TIMEOUT' });
  result ??= await connectSmartphone(camera);
  if (result.model && result.model !== camera.model) await useSettings.getState().update({ camera: { model: result.model } });
  return result;
}

async function connectHome(camera: Settings['camera']) {
  let transport: Transport;
  if (camera.auth === 'ssh') {
    const creds = await getCameraCredentials();
    if (!creds || !camera.fingerprint) throw new Error('Camera credentials missing');
    transport = { kind: 'ssh', ...creds, fingerprint: camera.fingerprint };
  } else {
    transport = { kind: 'plain', guid: await ensureCameraGuid() };
  }
  // ponytail: the native TCP connect polls 10 s without checking cancel, so an absent camera still costs up to 10 s
  // before the fallback; make tcpConnect cancel-aware if that wait matters
  const pending = connect(camera.host, transport, FRIENDLY_NAME);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('Camera not reachable on this network'), { code: 'ERR_TIMEOUT' })), HOME_TIMEOUT_MS);
  });
  try {
    await Promise.race([pending, timeout]);
  } catch (e) {
    await disconnect().catch(() => undefined);
    await pending.catch(() => undefined);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  const result = await openSession('pcRemote');
  activeMode = 'pcRemote';
  return result;
}

async function connectSmartphone(camera: Settings['camera']) {
  if (!camera.bleId) throw new NotPairedError();
  const { ssid, password } = await startCameraWifi(camera.bleId);
  cameraSsid = ssid;
  setCameraWifi(true);
  try {
    const host = await joinCameraWifi(ssid, password);
    await connect(host, { kind: 'plain', guid: await ensureCameraGuid() }, FRIENDLY_NAME);
    const result = await openSession('smartphone');
    activeMode = 'smartphone';
    return result;
  } catch (e) {
    await disconnect().catch(() => undefined);
    await leaveCameraWifi(ssid).catch(() => undefined);
    cameraSsid = '';
    setCameraWifi(false);
    throw e;
  }
}

/** Smartphone: leave transfer, end the direct connection, drop the AP. pcRemote: just disconnect. */
export function closeCamera(tx: Tx = transaction): Promise<void> {
  if (connecting) {
    closing = true;
    void disconnect().catch(() => undefined); // cut a pending SSH/TCP connect short
  }
  return serial(() => closeNow(tx));
}

async function closeNow(tx: Tx): Promise<void> {
  const mode = activeMode;
  activeMode = null;
  if (mode === 'smartphone') {
    const quiet = (p: Promise<unknown>) => p.catch(() => undefined);
    if (inTransfer) await quiet(control(tx, TRANSFER_MODE, bytes(1, 0)));
    await quiet(control(tx, END_DIRECT, bytes(2, 0)));
    await quiet(control(tx, END_DIRECT, bytes(1, 0)));
    inTransfer = false;
    await quiet(disconnect());
    if (cameraSsid) await quiet(leaveCameraWifi(cameraSsid));
    cameraSsid = '';
    setCameraWifi(false);
  } else {
    await disconnect().catch(() => undefined);
  }
}

/** Cached 0x923E type-1 thumbnail as a file:// uri; the name is deterministic so a reload reuses it. */
export async function thumbnail(content: CameraContent, file: CameraFile, tx: Tx = transaction): Promise<string> {
  const dest = new File(ensureDir(new Directory(Paths.cache, 'camera-thumbs')), `${content.contentId}-${content.createdUtc}-${file.fileId}-${file.size}.jpg`); // contentIds restart after a card format
  if (dest.exists && dest.size > 0) return dest.uri;
  const reply = await tx(Op.GetContentsCompressedData, [content.contentId, (SLOT << 24) | file.fileId, 1]);
  if (reply.code === Rc.DeviceBusy || reply.code === Rc.OperationNotSupported) throw new CameraBusyError(reply.code);
  if (reply.code !== Rc.OK || !reply.data.length) throw new Error(`Thumbnail failed (${hex(reply.code)})`);
  dest.create({ overwrite: true });
  dest.write(reply.data);
  return dest.uri;
}

let awakeCount = 0;
/** Reference-counted; call the returned function when the transfer ends. */
export async function keepAwakeDuringTransfer(): Promise<() => void> {
  if (awakeCount++ === 0) await activateKeepAwakeAsync('camera-transfer');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--awakeCount === 0) void deactivateKeepAwake('camera-transfer');
  };
}

/** Runs `fn` with the screen kept awake. */
export async function withKeepAwake<T>(fn: () => Promise<T>): Promise<T> {
  const release = await keepAwakeDuringTransfer();
  try {
    return await fn();
  } finally {
    release();
  }
}

let lane: Promise<unknown> = Promise.resolve();
/**
 * Runs `fn` on an open camera session, one caller at a time. Reuses a session somebody else opened (the card browser),
 * otherwise opens one and closes it afterwards.
 */
export function withCamera<T>(fn: () => Promise<T>, opts: { homeOnly?: boolean } = {}): Promise<T> {
  const run = async () => {
    const reuse = activeMode !== null;
    if (!reuse) await connectCamera(opts);
    try {
      return await fn();
    } finally {
      if (!reuse) await closeCamera().catch(() => undefined);
    }
  };
  const p = lane.then(run, run);
  lane = p.catch(() => undefined);
  return p;
}
