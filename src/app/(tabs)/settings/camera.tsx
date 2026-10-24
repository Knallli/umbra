import { Button, LabeledContent, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { disabled, listRowBackground } from '@expo/ui/swift-ui/modifiers';
import { gpsStop } from 'camera-link';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { SettingsForm } from '@/components/SettingsForm';
import { formatDateTime } from '@/design/format';
import { color } from '@/design/tokens';
import { isCameraSetUp } from '@/features/camera/errors';
import { useCamera } from '@/features/camera/store';
import { deleteCameraCredentials, useSettings } from '@/features/settings/settings';
import de from '@/i18n/de';

const row = [listRowBackground(color.surface)];

export default function CameraSettings() {
  const { settings, update } = useSettings();
  const { camera } = settings;
  const gps = useCamera((s) => s.gps);
  const setUp = isCameraSetUp(camera);
  const gpsAvailable = !!camera.bleId; // GPS runs over BLE, independent of how photos are transferred

  useEffect(() => void useCamera.getState().refreshGps(), []);

  const forgetCamera = async () => {
    await gpsStop().catch(() => undefined);
    await deleteCameraCredentials();
    await update({ camera: { bleId: '', host: '', fingerprint: '', model: '', gps: false } });
    void useCamera.getState().refreshGps();
  };

  const gpsFooter = !gpsAvailable
    ? de.settings.gpsNeedsSmartphone
    : gps?.permission === 'denied'
      ? de.settings.gpsDenied
      : gps?.lastSentAt
        ? de.settings.gpsLastSent(formatDateTime(new Date(gps.lastSentAt).toISOString()))
        : camera.gps
          ? de.settings.gpsNotSent
          : '';

  return (
    <SettingsForm>
      <Section title={de.settings.cameraSection} modifiers={row}>
        <LabeledContent label={de.settings.cameraModel}>
          <Text>{setUp ? camera.model || de.camera.notSetUp : de.camera.notSetUp}</Text>
        </LabeledContent>
        <LabeledContent label={de.settings.cameraMode}>
          <Text>{de.camera.modes[camera.mode]}</Text>
        </LabeledContent>
        <Button label={setUp ? de.settings.resetupCamera : de.settings.setupCamera} systemImage="camera.badge.ellipsis" onPress={() => router.push('/camera/setup')} />
      </Section>

      <Section title={de.settings.wifiImportSection} footer={<Text>{de.settings.importRawFooter}</Text>} modifiers={row}>
        <Toggle label={de.settings.importRaw} isOn={camera.importRaw} onIsOnChange={(v) => void update({ camera: { importRaw: v } })} />
      </Section>

      <Section title={de.settings.locationSection} footer={gpsFooter ? <Text>{gpsFooter}</Text> : undefined} modifiers={row}>
        <Toggle
          label={de.settings.sendGps}
          isOn={camera.gps && gpsAvailable}
          onIsOnChange={(v) => void useCamera.getState().setGps(v).catch(() => useCamera.getState().refreshGps())}
          modifiers={[disabled(!gpsAvailable)]}
        />
      </Section>

      {setUp && (
        <Section modifiers={row}>
          <Button label={de.settings.forgetCamera} role="destructive" onPress={() => void forgetCamera()} />
        </Section>
      )}
    </SettingsForm>
  );
}
