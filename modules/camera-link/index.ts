import { requireNativeModule, type NativeModule } from 'expo';

export type Transport =
  | { kind: 'ssh'; user: string; password: string; fingerprint: string } // Access Authen. On
  | { kind: 'plain'; guid: string }; // Access Authen. Off

export type PtpReply = { code: number; params: number[]; data: Uint8Array };
export type ScanResult = { host: string; ssh: boolean; plain: boolean };
export type BleCamera = { id: string; name: string; rssi: number; pairing: boolean };
export type GpsStatus = {
  enabled: boolean;
  connected: boolean;
  lastSentAt: number | null;
  cameraEnabled: boolean | null;
  permission: 'unknown' | 'denied' | 'whenInUse' | 'always';
};

type CameraLinkEvents = {
  onEvent(e: { code: number; params: number[] }): void;
  onProgress(e: { written: number; total: number }): void;
  onDisconnect(e: { reason: string }): void;
  onBle(e: { id: string; connected: boolean }): void;
  onGps(e: { connected: boolean; lastSentAt: number | null; error?: string }): void;
};

declare class CameraLinkNative extends NativeModule<CameraLinkEvents> {
  scan(): Promise<ScanResult[]>;
  hostKey(host: string): Promise<string>;
  connect(host: string, t: Transport, friendlyName: string): Promise<void>;
  transaction(op: number, params: number[], dataOut?: Uint8Array): Promise<PtpReply>;
  download(contentId: number, fileRef: number, size: number, destUri: string, chunkSize?: number): Promise<number>;
  disconnect(): Promise<void>;
  bleScan(seconds: number): Promise<BleCamera[]>;
  blePair(id: string): Promise<{ id: string; name: string }>;
  startCameraWifi(id: string): Promise<{ ssid: string; password: string }>;
  joinCameraWifi(ssid: string, password: string): Promise<string>;
  leaveCameraWifi(ssid: string): Promise<void>;
  gpsStart(id: string): Promise<void>;
  gpsStop(): Promise<void>;
  gpsStatus(): Promise<GpsStatus>;
  bleWatch(id: string): Promise<void>;
}

const native = requireNativeModule<CameraLinkNative>('CameraLink');

/** Unicast probe of the Wi-Fi /24 on ports 22 and 15740. */
export const scan = (): Promise<ScanResult[]> => native.scan();
/** 'SHA256:<unpadded base64>' of the SSH host key, no login. */
export const hostKey = (host: string): Promise<string> => native.hostKey(host);
export const connect = (host: string, t: Transport, friendlyName: string): Promise<void> => native.connect(host, t, friendlyName);
/** One PTP transaction; resolves with the response code instead of throwing on non-OK. */
export const transaction = (op: number, params: number[], dataOut?: Uint8Array): Promise<PtpReply> => native.transaction(op, params, dataOut);
/** 0x923D loop, `chunkSize` bytes per request (default 4 MiB); returns bytes written. */
export const download = (contentId: number, fileRef: number, size: number, destUri: string, chunkSize?: number): Promise<number> =>
  native.download(contentId, fileRef, size, destUri, chunkSize);
export const disconnect = (): Promise<void> => native.disconnect();

/** Scans for Sony cameras advertising over BLE (company id 0x012D). */
export const bleScan = (seconds: number): Promise<BleCamera[]> => native.bleScan(seconds);
/** Connects and pairs (system dialog), keeps the link. */
export const blePair = (id: string): Promise<{ id: string; name: string }> => native.blePair(id);
/** Starts the camera's smartphone AP over BLE; returns its SSID and password. */
export const startCameraWifi = (id: string): Promise<{ ssid: string; password: string }> => native.startCameraWifi(id);
/** Joins the camera AP; resolves with the gateway IPv4 (the camera). */
export const joinCameraWifi = (ssid: string, password: string): Promise<string> => native.joinCameraWifi(ssid, password);
export const leaveCameraWifi = (ssid: string): Promise<void> => native.leaveCameraWifi(ssid);
export const gpsStart = (id: string): Promise<void> => native.gpsStart(id);
export const gpsStop = (): Promise<void> => native.gpsStop();
export const gpsStatus = (): Promise<GpsStatus> => native.gpsStatus();
export const bleWatch = (id: string): Promise<void> => native.bleWatch(id);

export const onEvent = (cb: CameraLinkEvents['onEvent']) => native.addListener('onEvent', cb);
export const onProgress = (cb: CameraLinkEvents['onProgress']) => native.addListener('onProgress', cb);
export const onDisconnect = (cb: CameraLinkEvents['onDisconnect']) => native.addListener('onDisconnect', cb);
export const onBle = (cb: CameraLinkEvents['onBle']) => native.addListener('onBle', cb);
export const onGps = (cb: CameraLinkEvents['onGps']) => native.addListener('onGps', cb);
