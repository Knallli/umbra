import { Button, LabeledContent, Picker, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled, foregroundStyle, listRowBackground, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import { gpsStop } from 'camera-link';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { SettingsForm } from '@/components/SettingsForm';
import { formatAgo, formatDateTime } from '@/design/format';
import { color } from '@/design/tokens';
import { useAutoPull, watchBle } from '@/features/camera/autopull';
import { isCameraSetUp } from '@/features/camera/errors';
import { useCamera } from '@/features/camera/store';
import { deleteCameraCredentials, useSettings, type AutoPull } from '@/features/settings/settings';
import de from '@/i18n/de';

const row = [listRowBackground(color.surface)];
const pullModes = (['off', 'previews', 'jpeg', 'raw', 'raw+jpeg'] as const).map((value) => ({ value, label: de.settings.autoPullModes[value] }));
const pullTriggers = (['open', 'open+ble'] as const).map((value) => ({ value, label: de.settings.autoPullTriggers[value] }));

export default function CameraSettings() {
  const { settings, update } = useSettings();
  const { camera } = settings;
  const gps = useCamera((s) => s.gps);
  const setUp = isCameraSetUp(camera);
  const gpsAvailable = !!camera.bleId; // GPS runs over BLE, independent of how photos are transferred
  const ap = camera.autoPull;
  const pullError = useAutoPull((s) => s.error);
  const setPull = (patch: Partial<AutoPull>) => void update({ camera: { autoPull: { ...ap, ...patch } } }).then(watchBle);

  useEffect(() => void useCamera.getState().refreshGps(), []);

  const forgetCamera = async () => {
    await gpsStop().catch(() => undefined);
    await deleteCameraCredentials();
    await update({ camera: { bleId: '', host: '', fingerprint: '', model: '', gps: false } });
    void useCamera.getState().refreshGps();
  };

  const gpsStatus = !gpsAvailable
    ? de.settings.gpsNeedsSmartphone
    : gps?.permission === 'denied'
      ? de.settings.gpsDenied
      : gps?.lastSentAt
        ? `${de.settings.gpsLastSent(formatDateTime(new Date(gps.lastSentAt).toISOString()))} (${formatAgo(gps.lastSentAt)})`
        : camera.gps
          ? de.settings.gpsNotSent
          : '';
  const gpsFooter = [gpsStatus, camera.gps && gps?.permission === 'whenInUse' && de.settings.gpsAlwaysHint, gpsAvailable && de.settings.gpsEfficient, gpsAvailable && de.settings.gpsMenuHint].filter(Boolean).join('\n\n');

  return (
    <SettingsForm>
      <Section title={de.settings.cameraSection} footer={setUp ? <Text>{camera.mode === 'smartphone' ? de.settings.smartphoneFooter : de.settings.pcRemoteFooter}</Text> : undefined} modifiers={row}>
        <LabeledContent label={de.settings.cameraModel}>
          <Text>{setUp ? camera.model || de.camera.notSetUp : de.camera.notSetUp}</Text>
        </LabeledContent>
        <LabeledContent label={de.settings.cameraMode}>
          <Text>{de.camera.modes[camera.mode]}</Text>
        </LabeledContent>
        {setUp && camera.gps && gps && <Text>{gps.connected ? de.settings.bleConnected : de.settings.bleDisconnected}</Text>}
        <Button label={setUp ? de.settings.resetupCamera : de.settings.setupCamera} systemImage="camera.badge.ellipsis" onPress={() => router.push('/camera/setup')} />
      </Section>

      {setUp && (
        <Section
          title={de.settings.autoPullSection}
          footer={<Text>{ap.mode === 'off' ? de.settings.autoPullFooters.off : `${de.settings.autoPullFooters[ap.mode]}\n\n${de.settings.autoPullTriggerFooters[ap.trigger]}\n\n${de.settings.autoPullFirst}`}</Text>}
          modifiers={row}
        >
          <Picker label={de.settings.autoPullMode} selection={ap.mode} modifiers={[accessibilityLabel(de.settings.autoPullMode)]} onSelectionChange={(v: AutoPull['mode']) => setPull({ mode: v })}>
            {pullModes.map((m) => (
              <Text key={m.value} modifiers={[tag(m.value)]}>{m.label}</Text>
            ))}
          </Picker>
          {ap.mode !== 'off' && (
            <Picker label={de.settings.autoPullTrigger} selection={ap.trigger} modifiers={[pickerStyle('segmented'), accessibilityLabel(de.settings.autoPullTrigger)]} onSelectionChange={(v: AutoPull['trigger']) => setPull({ trigger: v })}>
              {pullTriggers.map((t) => (
                <Text key={t.value} modifiers={[tag(t.value)]}>{t.label}</Text>
              ))}
            </Picker>
          )}
          {ap.mode !== 'off' &&
            (ap.onlyNewSince ? (
              <Button label={`${de.settings.autoPullSinceOn(formatDateTime(new Date(ap.onlyNewSince).toISOString()))}. ${de.settings.autoPullSinceReset}`} onPress={() => setPull({ onlyNewSince: null })} />
            ) : (
              <Button label={de.settings.autoPullSince} systemImage="clock" onPress={() => setPull({ onlyNewSince: Date.now() })} />
            ))}
          {!!pullError && <Text modifiers={[foregroundStyle(color.danger)]}>{de.settings.autoPullError(pullError)}</Text>}
        </Section>
      )}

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
