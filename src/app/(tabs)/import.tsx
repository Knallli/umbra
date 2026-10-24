import { Host, ProgressView } from '@expo/ui/swift-ui';
import { tint } from '@expo/ui/swift-ui/modifiers';
import { Directory } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CullingCard } from '@/components/CullingCard';
import { Icon } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { color, radius, space, type } from '@/design/tokens';
import { stopAutoPull } from '@/features/camera/autopull';
import { listCatalog } from '@/features/camera/catalog';
import { cameraErrorMessage, isCameraSetUp } from '@/features/camera/errors';
import { importFromCamera } from '@/features/camera/import';
import { closeCamera, connectCamera, withKeepAwake } from '@/features/camera/session';
import { runImport, type ImportSummary } from '@/features/import/run';
import { usbSource } from '@/features/import/scan';
import { useSettings } from '@/features/settings/settings';
import de from '@/i18n/de';

type State =
  | { phase: 'idle' }
  | { phase: 'connecting' }
  | { phase: 'running'; done: number; total: number; name: string }
  | { phase: 'done'; summary: ImportSummary; cancelled: boolean }
  | { phase: 'error'; message: string };

export default function ImportScreen() {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<State>({ phase: 'idle' });
  const abort = useRef<AbortController | null>(null);
  const { camera } = useSettings((s) => s.settings);
  const setUp = isCameraSetUp(camera);

  const start = async () => {
    let dir: Directory;
    try {
      dir = await Directory.pickDirectoryAsync();
    } catch {
      return; // picker dismissed
    }
    const controller = new AbortController();
    abort.current = controller;
    setState({ phase: 'running', done: 0, total: 0, name: '' });
    try {
      const summary = await runImport(usbSource(dir), (done, total, name) => setState({ phase: 'running', done, total, name }), controller.signal);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setState({ phase: 'done', summary, cancelled: controller.signal.aborted });
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setState({ phase: 'error', message: `${de.import.error} (${e instanceof Error ? e.message : String(e)})` });
    }
  };

  const startWifi = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setState({ phase: 'connecting' });
    try {
      const summary = await withKeepAwake(async () => {
        await stopAutoPull(); // an automatic pass would cut the download
        await connectCamera();
        setState({ phase: 'running', done: 0, total: 0, name: de.import.listing });
        const contents = await listCatalog();
        return importFromCamera(contents, (done, total, name) => setState({ phase: 'running', done, total, name }), controller.signal);
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setState({ phase: 'done', summary, cancelled: controller.signal.aborted });
    } catch (e) {
      if (controller.signal.aborted) return setState({ phase: 'idle' }); // cancelled while connecting
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setState({ phase: 'error', message: cameraErrorMessage(e) });
    } finally {
      await closeCamera().catch(() => undefined);
    }
  };

  const cancel = () => {
    abort.current?.abort();
    if (state.phase === 'connecting') void closeCamera().catch(() => undefined); // the import loop is not running yet
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + space.xs, paddingBottom: insets.bottom + space.lg }]}
      contentInsetAdjustmentBehavior="never"
    >
      <Text style={styles.title} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit>
        {de.import.title}
      </Text>

      {state.phase === 'connecting' ? (
        <View style={styles.card}>
          <Text style={styles.body} accessibilityLiveRegion="polite">
            {de.import.connecting}
          </Text>
          <PrimaryButton variant="secondary" testID="import-cancel" label={de.import.cancel} onPress={cancel} />
        </View>
      ) : state.phase === 'running' ? (
        <View style={styles.card}>
          <Text style={styles.body}>{de.import.importing}</Text>
          <Host style={{ height: 8 }} colorScheme="dark">
            <ProgressView value={state.total ? state.done / state.total : null} modifiers={[tint(color.accent)]} />
          </Host>
          <Text style={styles.value} accessibilityLiveRegion="polite">
            {de.import.progress(state.done, state.total)}
          </Text>
          <Text style={styles.caption} numberOfLines={1}>
            {state.name}
          </Text>
          <PrimaryButton variant="secondary" testID="import-cancel" label={de.import.cancel} onPress={cancel} />
        </View>
      ) : (
        <>
          <Text style={styles.body}>{de.import.intro}</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <Icon name="wifi" tint={color.accent} />
              <Text style={styles.sectionTitle}>{de.import.wifiTitle}</Text>
            </View>
            {setUp ? (
              <>
                <Text style={styles.body}>{camera.model || de.camera.modes[camera.mode]}</Text>
                <Text style={styles.caption}>{de.camera.modes[camera.mode]}</Text>
                <PrimaryButton testID="import-new" label={de.import.importNew} onPress={() => void startWifi()} />
                <PrimaryButton variant="secondary" testID="import-choose" label={de.import.choose} onPress={() => router.push('/camera/browse')} />
              </>
            ) : (
              <>
                <Text style={styles.body}>{de.import.wifiExplainer}</Text>
                <PrimaryButton testID="import-setup" label={de.import.setup} onPress={() => router.push('/camera/setup')} />
              </>
            )}
          </View>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{de.import.usbTitle}</Text>
            {de.import.steps.map((step, i) => (
              <View key={step} style={styles.step}>
                <Text style={styles.stepNo}>{i + 1}</Text>
                <Text style={[styles.body, styles.stepText]}>{step}</Text>
              </View>
            ))}
            <PrimaryButton variant="secondary" testID="import-usb" label={de.import.pick} onPress={() => void start()} />
          </View>
        </>
      )}

      {state.phase === 'error' && <Text style={[styles.body, { color: color.danger }]}>{state.message}</Text>}

      {state.phase === 'done' && <Result summary={state.summary} cancelled={state.cancelled} />}
    </ScrollView>
  );
}

function Result({ summary, cancelled }: { summary: ImportSummary; cancelled: boolean }) {
  const { imported, duplicates, inImmich, failed, warnings } = summary;
  return (
    <>
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>{de.import.summary}</Text>
      {cancelled && <Text style={styles.caption}>{de.import.cancelled}</Text>}
      {!imported && !duplicates && !inImmich && !failed.length && <Text style={styles.body}>{de.import.nothingNew}</Text>}
      <View style={styles.stats}>
        <Stat n={imported} label={de.import.imported} tint={imported ? color.success : color.text} />
        <Stat n={duplicates} label={de.import.duplicates} />
        <Stat n={inImmich} label={de.import.inImmich} />
        <Stat n={failed.length} label={de.import.failed} tint={failed.length ? color.danger : color.text} />
      </View>
      {failed.map((f) => (
        <Text key={f.name} style={styles.caption}>{`${f.name}: ${f.error}`}</Text>
      ))}
      {warnings.length > 0 && <Text style={styles.sectionTitle}>{de.import.warnings}</Text>}
      {warnings.map((w) => (
        <Text key={w.name} style={styles.caption}>{`${w.name}: ${w.error}`}</Text>
      ))}
      {imported > 0 && <PrimaryButton variant="secondary" label={de.import.toLibrary} onPress={() => router.navigate('/')} />}
    </View>
    {imported > 0 && summary.sessionId && <CullingCard sessionId={summary.sessionId} />}
    </>
  );
}

function Stat({ n, label, tint: c = color.text }: { n: number; label: string; tint?: string }) {
  return (
    <View style={{ flex: 1 }} accessible accessibilityLabel={`${n} ${label}`}>
      <Text style={[styles.statNumber, { color: c }]}>{n}</Text>
      <Text style={styles.caption}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  content: { paddingHorizontal: space.md, gap: space.md },
  title: { ...type.largeTitle, color: color.text },
  body: { ...type.body, color: color.text },
  caption: { ...type.caption, color: color.textSecondary },
  value: { ...type.value, color: color.textSecondary },
  sectionTitle: { ...type.callout, color: color.text },
  card: { backgroundColor: color.surface, borderRadius: radius.md, padding: space.md, gap: space.sm },
  step: { flexDirection: 'row', gap: space.sm },
  stepNo: { ...type.value, color: color.textSecondary, width: 16 },
  stepText: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stats: { flexDirection: 'row', gap: space.sm },
  statNumber: { ...type.title, fontVariant: ['tabular-nums'] },
});
