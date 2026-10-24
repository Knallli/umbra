import type { Settings } from '@/features/settings/settings';
import de from '@/i18n/de';
import { CameraBusyError } from './contents';
import { NotPairedError, UnsupportedCameraError } from './session';

const CODES = ['ERR_HOSTKEY', 'ERR_AUTH', 'ERR_TIMEOUT', 'ERR_IO', 'ERR_INIT', 'ERR_BLE_OFF', 'ERR_BLE_TIMEOUT', 'ERR_BLE_PAIRING', 'ERR_WIFI_START', 'ERR_WIFI_JOIN'] as const;

/** German message for anything the camera layer can throw; unknown errors keep their text. */
export function cameraErrorMessage(e: unknown): string {
  if (e instanceof CameraBusyError) return de.camera.errors.busy;
  if (e instanceof NotPairedError) return de.camera.errors.notPaired;
  if (e instanceof UnsupportedCameraError) return de.camera.errors.unsupported;
  const text = e instanceof Error ? e.message : String(e);
  const code = (e as { code?: unknown } | null)?.code;
  // expo-modules put the code on `.code`; a wrapped error only carries it in the message
  const known = CODES.find((c) => c === code || text.includes(c));
  return known ? de.camera.errors[known] : `${de.camera.errors.generic} (${text})`;
}

/** Set up when either path works: a BLE pairing (camera Wi-Fi) or a host with a confirmed fingerprint (home network). */
export const isCameraSetUp = (c: Settings['camera']) => !!c.bleId || (!!c.host && !!c.fingerprint);

/** What to try for an error `cameraErrorMessage` explains; null when there is no specific advice. */
export function cameraErrorHint(e: unknown): string | null {
  if (e instanceof CameraBusyError) return de.camera.errorHints.busy;
  if (e instanceof NotPairedError) return de.camera.errorHints.notPaired;
  if (e instanceof UnsupportedCameraError) return de.camera.errorHints.unsupported;
  const text = e instanceof Error ? e.message : String(e);
  const code = (e as { code?: unknown } | null)?.code;
  const known = CODES.find((c) => c === code || text.includes(c));
  return known ? de.camera.errorHints[known] : null;
}
