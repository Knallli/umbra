import { bleScan, hostKey, scan, type BleCamera, type ScanResult } from 'camera-link';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import Animated, { FadeInRight, FadeOutLeft, interpolateColor, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SFSymbol } from 'sf-symbols-typescript';
import { IconButton } from '@/components/Icon';
import { PressableScale } from '@/components/PressableScale';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Pulse } from '@/components/Pulse';
import { color, motion, radius, space, tile, type } from '@/design/tokens';
import { cameraErrorHint, cameraErrorMessage } from '@/features/camera/errors';
import { closeCamera, connectCamera } from '@/features/camera/session';
import { useCamera } from '@/features/camera/store';
import { deleteCameraCredentials, getCameraCredentials, setCameraCredentials, useSettings, type Settings } from '@/features/settings/settings';
import de from '@/i18n/de';

type Mode = Settings['camera']['mode'];
type Stage = 'choose' | 'prepare' | 'connect' | 'done';
const STAGES: Stage[] = ['choose', 'prepare', 'connect', 'done'];
const MODE_SYMBOL: Record<Mode, SFSymbol> = { smartphone: 'iphone.radiowaves.left.and.right', pcRemote: 'wifi.router' };

export default function CameraSetup() {
  const insets = useSafeAreaInsets();
  const update = useSettings((s) => s.update);
  const [stage, setStage] = useState<Stage>('choose');
  const [mode, setMode] = useState<Mode>(useSettings.getState().settings.camera.mode);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [errorHint, setErrorHint] = useState<string | null>(null);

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
    setErrorHint(null);
    try {
      await fn();
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(cameraErrorMessage(e));
      setErrorHint(cameraErrorHint(e));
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
      setStage('done');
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
      setStage('done');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    });

  // Smartphone mode: the search starts as soon as the pairing step opens, so there is no extra tap.
  const autoSearched = useRef(false);
  useEffect(() => {
    if (stage === 'connect' && mode === 'smartphone' && !autoSearched.current) {
      autoSearched.current = true;
      void search();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, mode]);

  const index = STAGES.indexOf(stage);
  const goBack = () => {
    setError('');
    if (fingerprint) return setFingerprint('');
    setStage(STAGES[Math.max(0, index - 1)]);
  };
  const next = () => {
    void Haptics.selectionAsync();
    setError('');
    setStage(STAGES[index + 1]);
  };

  const title =
    stage === 'connect'
      ? fingerprint
        ? de.camera.stageTitles.fingerprint
        : mode === 'smartphone' ? de.camera.stageTitles.connectSmartphone : de.camera.stageTitles.connectPc
      : de.camera.stageTitles[stage];

  const pcReady = !!host.trim() && !!user.trim() && !!password;
  const footer =
    stage === 'choose' || stage === 'prepare' ? (
      <PrimaryButton testID="setup-next-stage" label={de.camera.continue} onPress={next} />
    ) : stage === 'connect' && mode === 'pcRemote' ? (
      fingerprint ? (
        <View style={{ gap: space.xs }}>
          <PrimaryButton testID="setup-fp-yes" label={de.camera.fingerprintMatch} busy={!!busy} onPress={() => void confirm()} />
          <PrimaryButton testID="setup-fp-no" variant="secondary" label={de.camera.fingerprintMismatch} disabled={!!busy} onPress={() => setFingerprint('')} />
        </View>
      ) : (
        <PrimaryButton testID="setup-next" label={busy === de.camera.checking ? busy : de.camera.next} busy={busy === de.camera.checking} disabled={!pcReady} onPress={() => void checkHost()} />
      )
    ) : stage === 'connect' ? (
      <PrimaryButton testID="setup-ble-scan" variant="secondary" label={busy === de.camera.searching ? busy : de.camera.searchAgain} busy={busy === de.camera.searching} disabled={!!busy} onPress={() => void search()} />
    ) : (
      <View style={{ gap: space.xs }}>
        <PrimaryButton testID="setup-import" label={de.camera.toImport} onPress={() => { router.dismiss(); router.navigate('/import'); }} />
        <PrimaryButton testID="setup-done" variant="secondary" label={de.camera.done} onPress={() => router.back()} />
      </View>
    );

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: space.sm }]}>
        {index > 0 && stage !== 'done' ? (
          <IconButton name="chevron.backward" label={de.camera.back} tint={color.text} disabled={!!busy} onPress={goBack} />
        ) : (
          <View style={{ width: 44 }} />
        )}
        <Text style={styles.stepOf} accessibilityLiveRegion="polite">{de.camera.stepOf(index + 1, STAGES.length)}</Text>
        <IconButton name="xmark" label={de.camera.close} tint={color.text} onPress={() => router.back()} />
      </View>
      <StepBar index={index} />

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Animated.View key={`${stage}-${!!fingerprint}`} entering={FadeInRight.duration(motion.slow)} exiting={FadeOutLeft.duration(motion.base)} style={styles.stage}>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>

          {stage === 'choose' && (
            <>
              <Text style={styles.lead}>{de.camera.chooseLead}</Text>
              {(['smartphone', 'pcRemote'] as const).map((m) => (
                <ModeCard
                  key={m}
                  testID={`setup-mode-${m}`}
                  symbol={MODE_SYMBOL[m]}
                  card={m === 'smartphone' ? de.camera.cardSmartphone : de.camera.cardPc}
                  selected={mode === m}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setMode(m);
                  }}
                />
              ))}
              <View style={styles.hint}>
                <SymbolView name="cable.connector" size={18} tintColor={color.textSecondary} />
                <Text style={[styles.caption, { flex: 1 }]}>{de.camera.chooseFooter}</Text>
              </View>
            </>
          )}

          {stage === 'prepare' && (
            <>
              <Pulse symbol="camera.fill" tint={tile.camera} />
              <Text style={styles.lead}>{de.camera.prepareLead}</Text>
              <Steps steps={mode === 'smartphone' ? de.camera.smartphoneSteps : de.camera.pcSteps} />
              <Text style={styles.caption}>{de.camera.prepareHints[mode]}</Text>
              <Text style={styles.caption}>{de.camera.menuHint}</Text>
            </>
          )}

          {stage === 'connect' && mode === 'smartphone' && (
            <>
              <Pulse symbol="antenna.radiowaves.left.and.right" tint={tile.camera} active={!!busy} />
              <Text style={[styles.caption, { textAlign: 'center' }]}>{de.camera.connectHints.smartphone}</Text>
              {busy ? (
                <Text style={[styles.lead, { textAlign: 'center' }]} accessibilityLiveRegion="polite">
                  {busy === de.camera.pairing ? de.camera.pairingHint : busy}
                </Text>
              ) : null}
              {cameras?.length === 0 && !busy && <Text style={[styles.lead, { textAlign: 'center' }]}>{de.camera.noCameras}</Text>}
              {cameras?.map((c) => (
                <PressableScale
                  key={c.id}
                  testID={`setup-ble-${c.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${c.name}, ${c.rssi > -70 ? de.camera.signalStrong : de.camera.signalWeak}`}
                  disabled={!!busy}
                  onPress={() => void pair(c)}
                  style={[styles.card, styles.row]}
                >
                  <View style={[styles.miniTile, { backgroundColor: tile.camera }]}>
                    <SymbolView name="camera.fill" size={16} tintColor="#FFFFFF" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.body}>{c.name}</Text>
                    <Text style={styles.caption}>{c.pairing ? de.camera.pairingOpen : c.rssi > -70 ? de.camera.signalStrong : de.camera.signalWeak}</Text>
                  </View>
                  <SymbolView name="chevron.right" size={12} tintColor={color.textTertiary} weight="semibold" />
                </PressableScale>
              ))}
            </>
          )}

          {stage === 'connect' && mode === 'pcRemote' && !fingerprint && (
            <>
              <Text style={styles.lead}>{de.camera.pcLead}</Text>
              <Text style={styles.caption}>{de.camera.connectHints.pcRemote}</Text>
              <PrimaryButton testID="setup-scan" variant="secondary" label={busy === de.camera.scanning ? busy : de.camera.scanNetwork} busy={busy === de.camera.scanning} onPress={() => void searchHosts()} />
              {hosts?.length === 0 && <Text style={styles.caption}>{de.camera.noHosts}</Text>}
              {hosts?.map((h) => (
                <PressableScale
                  key={h.host}
                  testID={`setup-host-${h.host}`}
                  accessibilityRole="button"
                  accessibilityLabel={h.host}
                  accessibilityState={{ selected: h.host === host }}
                  onPress={() => setHost(h.host)}
                  style={[styles.card, styles.row, h.host === host && { borderColor: color.accent }]}
                >
                  <Text style={[styles.body, { flex: 1 }]}>{h.host}</Text>
                  {h.host === host && <SymbolView name="checkmark.circle.fill" size={20} tintColor={color.accent} />}
                </PressableScale>
              ))}
              <Field testID="setup-host" label={de.camera.host} value={host} onChangeText={setHost} keyboardType="numbers-and-punctuation" />
              <Field testID="setup-user" label={de.camera.user} value={user} onChangeText={setUser} />
              <Field testID="setup-password" label={de.camera.password} value={password} onChangeText={setPassword} secure />
            </>
          )}

          {stage === 'connect' && mode === 'pcRemote' && !!fingerprint && (
            <View style={styles.card}>
              <Text style={styles.fingerprint} selectable testID="setup-fingerprint">{fingerprint}</Text>
              <Text style={styles.body}>{busy === de.camera.testing ? busy : de.camera.fingerprintQuestion}</Text>
            </View>
          )}

          {stage === 'done' && (
            <>
              <Pulse symbol="checkmark" tint={color.success} />
              <Text style={[styles.lead, { textAlign: 'center' }]}>
                {mode === 'smartphone' ? de.camera.paired(pairedName) : de.camera.ready} {de.camera.finishLead}
              </Text>
              {mode === 'smartphone' && (
                <View style={styles.card}>
                  <View style={styles.row}>
                    <Text style={[styles.body, { flex: 1 }]}>{de.camera.gpsOffer}</Text>
                    <Switch testID="setup-gps" accessibilityLabel={de.camera.gpsOffer} value={gps} onValueChange={(v) => void toggleGps(v)} trackColor={{ true: color.accent, false: color.surfaceRaised }} />
                  </View>
                  <Text style={styles.caption}>{de.camera.gpsHint}</Text>
                  <Text style={styles.caption}>{de.settings.gpsMenuHint}</Text>
                </View>
              )}
              <Text style={[styles.caption, { textAlign: 'center' }]}>{de.camera.doneHint}</Text>
            </>
          )}

          {!!error && (
            <View style={styles.errorBox} accessibilityLiveRegion="polite">
              <SymbolView name="exclamationmark.triangle.fill" size={18} tintColor={color.danger} />
              <View style={{ flex: 1, gap: space.xxs }}>
                <Text style={[styles.body, { color: color.danger }]} testID="setup-error">{error}</Text>
                {!!errorHint && <Text style={styles.caption}>{errorHint}</Text>}
              </View>
            </View>
          )}
        </Animated.View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + space.sm }]}>{footer}</View>
    </View>
  );
}

function StepBar({ index }: { index: number }) {
  return (
    <View style={styles.stepBar} accessible={false}>
      {STAGES.map((s, i) => (
        <Segment key={s} on={i <= index} />
      ))}
    </View>
  );
}

function Segment({ on }: { on: boolean }) {
  const v = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    v.value = withTiming(on ? 1 : 0, { duration: motion.slow });
  }, [on, v]);
  const style = useAnimatedStyle(() => ({ width: `${v.value * 100}%` }));
  return (
    <View style={styles.segment}>
      <Animated.View style={[styles.segmentFill, style]} />
    </View>
  );
}

function ModeCard({ symbol, card, selected, onPress, testID }: { symbol: SFSymbol; card: { title: string; body: string; badge: string }; selected: boolean; onPress: () => void; testID: string }) {
  const v = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    v.value = withSpring(selected ? 1 : 0, { damping: 20, stiffness: 260 });
  }, [selected, v]);
  const border = useAnimatedStyle(() => ({ borderColor: interpolateColor(v.value, [0, 1], [color.border, color.accent]) }));
  const check = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ scale: 0.6 + 0.4 * v.value }] }));
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${card.title}. ${card.body}`}
      onPress={onPress}
      scale={0.98}
    >
      <Animated.View style={[styles.modeCard, border]}>
        <View style={styles.row}>
          <View style={[styles.bigTile, { backgroundColor: `${tile.camera}2E` }]}>
            <SymbolView name={symbol} size={26} tintColor={tile.camera} />
          </View>
          <View style={{ flex: 1, gap: space.xxs }}>
            <Text style={styles.cardTitle}>{card.title}</Text>
            <Text style={styles.micro}>{card.badge}</Text>
          </View>
          <View style={styles.radio}>
            <Animated.View style={check}>
              <SymbolView name="checkmark.circle.fill" size={26} tintColor={color.accent} />
            </Animated.View>
          </View>
        </View>
        <Text style={styles.cardBody}>{card.body}</Text>
      </Animated.View>
    </PressableScale>
  );
}

function Steps({ steps }: { steps: readonly string[] }) {
  return (
    <View style={styles.card}>
      {steps.map((s, i) => (
        <View key={s} style={[styles.row, { alignItems: 'flex-start' }]}>
          <View style={styles.stepNo}>
            <Text style={styles.stepNoText}>{i + 1}</Text>
          </View>
          <Text style={[styles.body, { flex: 1 }]}>{s}</Text>
        </View>
      ))}
    </View>
  );
}

function Field({ label, value, onChangeText, secure, keyboardType, testID }: { label: string; value: string; onChangeText: (t: string) => void; secure?: boolean; keyboardType?: 'numbers-and-punctuation'; testID: string }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: space.xxs }}>
      <Text style={styles.caption}>{label}</Text>
      <TextInput
        testID={testID}
        style={[styles.input, focus && { borderColor: color.accent }]}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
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
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xs },
  stepOf: { ...type.value, color: color.textSecondary },
  stepBar: { flexDirection: 'row', gap: space.xxs, paddingHorizontal: space.md, paddingBottom: space.xs },
  segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: color.border, overflow: 'hidden' },
  segmentFill: { height: 3, backgroundColor: color.accent },
  content: { padding: space.md, paddingBottom: space.lg },
  stage: { gap: space.md },
  title: { ...type.largeTitle, color: color.text },
  lead: { ...type.body, color: color.textSecondary },
  body: { ...type.body, color: color.text },
  caption: { ...type.caption, color: color.textSecondary },
  micro: { ...type.micro, color: color.textSecondary },
  cardTitle: { ...type.body, fontWeight: '600', color: color.text },
  cardBody: { ...type.body, color: color.textSecondary },
  card: { backgroundColor: color.surface, borderRadius: radius.md, padding: space.md, gap: space.sm, borderWidth: 1, borderColor: color.surface },
  modeCard: { backgroundColor: color.surface, borderRadius: radius.lg, padding: space.md, gap: space.sm, borderWidth: 1.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  hint: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.xs },
  bigTile: { width: 52, height: 52, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  miniTile: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  radio: { width: 26, height: 26 },
  stepNo: { width: 24, height: 24, borderRadius: radius.pill, backgroundColor: color.surfaceRaised, alignItems: 'center', justifyContent: 'center' },
  stepNoText: { ...type.value, color: color.text },
  errorBox: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', backgroundColor: color.surface, borderRadius: radius.md, padding: space.md },
  fingerprint: { ...type.title, fontFamily: 'Menlo', color: color.text },
  input: { ...type.body, color: color.text, backgroundColor: color.surface, borderRadius: radius.md, paddingHorizontal: space.md, minHeight: 48, borderWidth: 1, borderColor: color.surface },
  footer: { paddingHorizontal: space.md, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, backgroundColor: color.bg },
});
