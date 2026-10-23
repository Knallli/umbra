import { bleScan, hostKey, scan, type BleCamera, type ScanResult } from 'camera-link';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Segmented } from '@/components/Segmented';
import { color, radius, space, type } from '@/design/tokens';
import { cameraErrorMessage } from '@/features/camera/errors';
import { closeCamera, connectCamera } from '@/features/camera/session';
import { useCamera } from '@/features/camera/store';
import { deleteCameraCredentials, getCameraCredentials, setCameraCredentials, useSettings, type Settings } from '@/features/settings/settings';
import de from '@/i18n/de';

type Mode = Settings['camera']['mode'];
const modeOptions = (['smartphone', 'pcRemote'] as const).map((value) => ({ value, label: de.camera.modeChoice[value] }));

export default function CameraSetup() {
  const insets = useSafeAreaInsets();
  const update = useSettings((s) => s.update);
  const [mode, setMode] = useState<Mode>(useSettings.getState().settings.camera.mode);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  // BLE
  const [cameras, setCameras] = useState<BleCamera[] | null>(null);
  const [pairedName, setPairedName] = useState('');
  const [gps, setGps] = useState(false);

  // PC Remote
  const [hosts, setHosts] = useState<ScanResult[] | null>(null);
  const [host, setHost] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [fingerprint, setFingerprint] = useState('');

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try {
      await fn();
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(cameraErrorMessage(e));
    } finally {
      setBusy('');
    }
  };

  const search = () =>
    run(de.camera.searching, async () => setCameras((await bleScan(8)).sort((a, b) => b.rssi - a.rssi)));

  const pair = (c: BleCamera) =>
    run(de.camera.pairing, async () => {
      await useCamera.getState().pairBle(c.id);
      await update({ camera: { mode: 'smartphone' } });
      setPairedName(c.name);
      setDone(true);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    });

  const toggleGps = (on: boolean) =>
    run('', async () => {
      await useCamera.getState().setGps(on);
      setGps(on);
    });

  const searchHosts = () =>
    run(de.camera.scanning, async () => {
      const found = (await scan()).filter((h) => h.ssh);
      setHosts(found);
      if (found.length === 1) setHost(found[0].host);
    });

  const checkHost = () =>
    run(de.camera.checking, async () => setFingerprint(await hostKey(host.trim())));

  const confirm = () =>
    run(de.camera.testing, async () => {
      const { mode: m, host: h, fingerprint: fp, auth } = useSettings.getState().settings.camera;
      const old = await getCameraCredentials();
      await update({ camera: { mode: 'pcRemote', host: host.trim(), fingerprint, auth: 'ssh' } });
      await setCameraCredentials(user, password);
      try {
        await connectCamera({ homeOnly: true });
      } catch (e) {
        // a failed test must not leave the camera set up
        await update({ camera: { mode: m, host: h, fingerprint: fp, auth } });
        if (old) await setCameraCredentials(old.user, old.password);
        else await deleteCameraCredentials();
        throw e;
      } finally {
        await closeCamera().catch(() => undefined);
      }
      setFingerprint('');
      setDone(true);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    });

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + space.xs }]}>
        <Text style={styles.title} accessibilityRole="header">
          {de.camera.setupTitle}
        </Text>
        <IconButton name="xmark" label={de.camera.close} onPress={() => router.back()} />
      </View>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.lg }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {done ? (
          <View style={styles.card}>
            <Text style={styles.body}>{mode === 'smartphone' ? de.camera.paired(pairedName) : de.camera.ready}</Text>
            {mode === 'smartphone' && (
              <View style={styles.row}>
                <Text style={[styles.body, { flex: 1 }]}>{de.camera.gpsOffer}</Text>
                <Switch testID="setup-gps" value={gps} onValueChange={(v) => void toggleGps(v)} trackColor={{ true: color.accent, false: color.surfaceRaised }} />
              </View>
            )}
            <PrimaryButton testID="setup-done" label={de.camera.done} onPress={() => router.back()} />
          </View>
        ) : fingerprint ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{de.camera.fingerprintTitle}</Text>
            <Text style={styles.fingerprint} selectable testID="setup-fingerprint">
              {fingerprint}
            </Text>
            <Text style={styles.body}>{de.camera.fingerprintQuestion}</Text>
            <PrimaryButton testID="setup-fp-yes" label={de.camera.fingerprintMatch} busy={!!busy} onPress={() => void confirm()} />
            <PrimaryButton testID="setup-fp-no" variant="secondary" label={de.camera.fingerprintMismatch} disabled={!!busy} onPress={() => setFingerprint('')} />
          </View>
        ) : (
          <>
            <Segmented options={modeOptions} value={mode} onChange={(m) => { setMode(m); setError(''); }} label={de.camera.modeLabel} />
            {mode === 'smartphone' ? (
              <>
                <Steps steps={de.camera.smartphoneSteps} />
                <PrimaryButton testID="setup-ble-scan" label={busy || de.camera.searchCameras} busy={!!busy} onPress={() => void search()} />
                {cameras?.length === 0 && <Text style={styles.caption}>{de.camera.noCameras}</Text>}
                {cameras?.map((c) => (
                  <Pressable
                    key={c.id}
                    testID={`setup-ble-${c.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={c.name}
                    disabled={!!busy}
                    onPress={() => void pair(c)}
                    style={({ pressed }) => [styles.card, styles.row, pressed && { backgroundColor: color.surfaceRaised }]}
                  >
                    <Text style={[styles.body, { flex: 1 }]}>{c.name}</Text>
                    {c.pairing && <Text style={styles.badge}>{de.camera.pairingOpen}</Text>}
                  </Pressable>
                ))}
                {busy === de.camera.pairing && <Text style={styles.caption}>{de.camera.pairingHint}</Text>}
              </>
            ) : (
              <>
                <Steps steps={de.camera.pcSteps} />
                <PrimaryButton testID="setup-scan" variant="secondary" label={busy === de.camera.scanning ? busy : de.camera.scanNetwork} busy={busy === de.camera.scanning} onPress={() => void searchHosts()} />
                {hosts?.length === 0 && <Text style={styles.caption}>{de.camera.noHosts}</Text>}
                {hosts?.map((h) => (
                  <Pressable
                    key={h.host}
                    testID={`setup-host-${h.host}`}
                    accessibilityRole="button"
                    accessibilityLabel={h.host}
                    onPress={() => setHost(h.host)}
                    style={[styles.card, styles.row, h.host === host && { borderColor: color.accent, borderWidth: 1 }]}
                  >
                    <Text style={styles.body}>{h.host}</Text>
                  </Pressable>
                ))}
                <Field testID="setup-host" label={de.camera.host} value={host} onChangeText={setHost} keyboardType="numbers-and-punctuation" />
                <Field testID="setup-user" label={de.camera.user} value={user} onChangeText={setUser} />
                <Field testID="setup-password" label={de.camera.password} value={password} onChangeText={setPassword} secure />
                <PrimaryButton testID="setup-next" label={busy === de.camera.checking ? busy : de.camera.next} busy={busy === de.camera.checking} disabled={!host.trim() || !user.trim() || !password} onPress={() => void checkHost()} />
              </>
            )}
          </>
        )}
        {busy === de.camera.testing && <Text style={styles.caption}>{busy}</Text>}
        {!!error && (
          <Text style={[styles.body, { color: color.danger }]} testID="setup-error" accessibilityLiveRegion="polite">
            {error}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

function Steps({ steps }: { steps: readonly string[] }) {
  return (
    <View style={styles.card}>
      {steps.map((s, i) => (
        <View key={s} style={styles.row}>
          <Text style={[styles.caption, { width: 16, alignSelf: 'flex-start' }]}>{i + 1}</Text>
          <Text style={[styles.body, { flex: 1 }]}>{s}</Text>
        </View>
      ))}
    </View>
  );
}

function Field({ label, value, onChangeText, secure, keyboardType, testID }: { label: string; value: string; onChangeText: (t: string) => void; secure?: boolean; keyboardType?: 'numbers-and-punctuation'; testID: string }) {
  return (
    <View style={{ gap: space.xxs }}>
      <Text style={styles.caption}>{label}</Text>
      <TextInput
        testID={testID}
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        secureTextEntry={secure}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={color.textTertiary}
        selectionColor={color.accent}
        accessibilityLabel={label}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md },
  title: { ...type.title, color: color.text },
  content: { paddingHorizontal: space.md, paddingTop: space.sm, gap: space.md },
  body: { ...type.body, color: color.text },
  caption: { ...type.caption, color: color.textSecondary },
  sectionTitle: { ...type.callout, color: color.text },
  card: { backgroundColor: color.surface, borderRadius: radius.md, padding: space.md, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  badge: { ...type.micro, color: color.accent },
  fingerprint: { ...type.title, fontFamily: 'Menlo', color: color.text },
  input: { ...type.body, color: color.text, backgroundColor: color.surface, borderRadius: radius.md, paddingHorizontal: space.md, minHeight: 48 },
});
