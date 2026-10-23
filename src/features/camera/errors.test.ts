jest.mock('camera-link', () => ({ transaction: jest.fn() }));

import { CameraBusyError } from './contents';
import { cameraErrorMessage, isCameraSetUp } from './errors';
import { NotPairedError } from './session';
import de from '@/i18n/de';
import { DEFAULT_SETTINGS } from '@/features/settings/settings';

describe('cameraErrorMessage', () => {
  it('maps typed errors', () => {
    expect(cameraErrorMessage(new CameraBusyError(0x2019))).toBe(de.camera.errors.busy);
    expect(cameraErrorMessage(new NotPairedError())).toBe(de.camera.errors.notPaired);
  });
  it('maps native codes from .code or the message', () => {
    expect(cameraErrorMessage(Object.assign(new Error('x'), { code: 'ERR_AUTH' }))).toBe(de.camera.errors.ERR_AUTH);
    expect(cameraErrorMessage(new Error('Call to function failed: ERR_BLE_OFF'))).toBe(de.camera.errors.ERR_BLE_OFF);
  });
  it('keeps unknown text', () => {
    expect(cameraErrorMessage(new Error('boom'))).toContain('boom');
  });
});

describe('isCameraSetUp', () => {
  const cam = DEFAULT_SETTINGS.camera;
  it('checks the fields of the active mode', () => {
    expect(isCameraSetUp(cam)).toBe(false);
    expect(isCameraSetUp({ ...cam, bleId: 'abc' })).toBe(true);
    expect(isCameraSetUp({ ...cam, mode: 'pcRemote', host: '1.2.3.4' })).toBe(false);
    expect(isCameraSetUp({ ...cam, mode: 'pcRemote', host: '1.2.3.4', fingerprint: 'SHA256:x' })).toBe(true);
  });
});
