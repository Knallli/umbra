import { Host, ProgressView } from '@expo/ui/swift-ui';
import { tint } from '@expo/ui/swift-ui/modifiers';
import { Directory } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { color, radius, space, type } from '@/design/tokens';
import { runImport, type ImportSummary } from '@/features/import/run';
import de from '@/i18n/de';

type State =
  | { phase: 'idle' }
  | { phase: 'running'; done: number; total: number; name: string }
  | { phase: 'done'; summary: ImportSummary; cancelled: boolean }
  | { phase: 'error'; message: string };

export default function ImportScreen() {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<State>({ phase: 'idle' });
  const abort = useRef<AbortController | null>(null);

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
      const summary = await runImport(dir, (done, total, name) => setState({ phase: 'running', done, total, name }), controller.signal);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setState({ phase: 'done', summary, cancelled: controller.signal.aborted });
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setState({ phase: 'error', message: `${de.import.error} (${e instanceof Error ? e.message : String(e)})` });
    }
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + space.xs, paddingBottom: insets.bottom + space.lg }]}
      contentInsetAdjustmentBehavior="never"
    >
      <Text style={styles.title} accessibilityRole="header">
        {de.import.title}
      </Text>

      {state.phase === 'running' ? (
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
          <PrimaryButton variant="secondary" label={de.import.cancel} onPress={() => abort.current?.abort()} />
        </View>
      ) : (
        <>
          <Text style={styles.body}>{de.import.intro}</Text>
          <View style={styles.card}>
            {de.import.steps.map((step, i) => (
              <View key={step} style={styles.step}>
                <Text style={styles.stepNo}>{i + 1}</Text>
                <Text style={[styles.body, styles.stepText]}>{step}</Text>
              </View>
            ))}
          </View>
          <PrimaryButton label={de.import.pick} onPress={() => void start()} />
          <View style={styles.disabledRow} accessibilityState={{ disabled: true }} accessible accessibilityLabel={`${de.import.wifi}, ${de.import.wifiSoon}`}>
            <Icon name="wifi" tint={color.textTertiary} />
            <Text style={[styles.body, { color: color.textTertiary, flex: 1 }]}>{de.import.wifi}</Text>
            <Text style={[styles.caption, { color: color.textTertiary }]}>{de.import.wifiSoon}</Text>
          </View>
        </>
      )}

      {state.phase === 'error' && <Text style={[styles.body, { color: color.danger }]}>{state.message}</Text>}

      {state.phase === 'done' && <Result summary={state.summary} cancelled={state.cancelled} />}
    </ScrollView>
  );
}

function Result({ summary, cancelled }: { summary: ImportSummary; cancelled: boolean }) {
  const { imported, duplicates, failed, warnings } = summary;
  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>{de.import.summary}</Text>
      {cancelled && <Text style={styles.caption}>{de.import.cancelled}</Text>}
      {!imported && !duplicates && !failed.length && <Text style={styles.body}>{de.import.nothingNew}</Text>}
      <View style={styles.stats}>
        <Stat n={imported} label={de.import.imported} tint={imported ? color.success : color.text} />
        <Stat n={duplicates} label={de.import.duplicates} />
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
  disabledRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.xs },
  stats: { flexDirection: 'row', gap: space.sm },
  statNumber: { ...type.title, fontVariant: ['tabular-nums'] },
});
