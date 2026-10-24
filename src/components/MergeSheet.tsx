import * as Haptics from 'expo-haptics';
import type { MergeMode } from 'image-engine';
import * as Engine from 'image-engine';
import { useEffect, useRef, useState } from 'react';
import { Alert, Modal, StyleSheet, Text, View } from 'react-native';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Segmented } from '@/components/Segmented';
import { color, radius, space, type } from '@/design/tokens';
import { OriginalError } from '@/features/immich/offload';
import { originalErrorMessage } from '@/features/immich/originalMessage';
import { loadFrames, MergeError, runMerge, type MergeProgress } from '@/features/merge/run';
import { FRAMES, mergeBlock, seriesIssues, suggestMode, type Frame } from '@/features/merge/series';
import de from '@/i18n/de';

/** German reason for a failed merge: our own refusals, original fetch errors, or the native error code (its message is English). */
function reason(e: unknown): string {
  if (e instanceof MergeError) return e.code === 'count' ? de.merge.errors.count(FRAMES.focus.min, FRAMES.hdr.max) : e.code === 'notFound' ? de.merge.errors.notFound : de.merge.blocked[e.code];
  if (e instanceof OriginalError) return originalErrorMessage(e);
  const code = (e as { code?: string } | null)?.code;
  if (code === 'ERR_DECODE') return de.merge.errors.decode;
  if (code === 'ERR_ENCODE' || code === 'ERR_IO') return de.merge.errors.save;
  return de.merge.errors.generic;
}

const MODES = (['hdr', 'focus'] as const).map((value) => ({ value, label: de.merge.modes[value] }));

/** Merges `ids` into one photo (ADR 0014): HDR bracket or focus stack, mode preselected from EXIF, warning for non-series, progress with cancel. */
export function MergeSheet({ visible, ids, onClose, onDone }: { visible: boolean; ids: string[]; onClose: () => void; onDone: (id: string) => void }) {
  const [loaded, setLoaded] = useState<{ key: string; frames: Frame[] } | null>(null);
  const [mode, setMode] = useState<MergeMode>('hdr');
  const [progress, setProgress] = useState<MergeProgress | null>(null); // null = not running
  const signal = useRef({ cancelled: false });
  const key = ids.join(',');
  const frames = loaded?.key === key ? loaded.frames : null; // null while the EXIF of this selection loads

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void loadFrames(ids).then((f) => {
      if (!alive) return;
      setLoaded({ key, frames: f });
      setMode(suggestMode(f));
    }).catch(() => alive && setLoaded({ key, frames: [] }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, key]);

  const run = async () => {
    signal.current = { cancelled: false };
    setProgress({ stage: 'fetch', done: 0, total: ids.length });
    try {
      const id = await runMerge(ids, mode, setProgress, signal.current);
      if (id) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onDone(id);
      } else {
        Alert.alert(de.merge.title, de.merge.cancelled);
      }
      onClose();
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(de.common.error, de.merge.failed(reason(e)));
    } finally {
      setProgress(null);
    }
  };

  const cancel = () => {
    signal.current.cancelled = true;
    void Engine.cancelMerge();
  };

  const running = progress !== null;
  const { min, max } = FRAMES[mode];
  const inRange = ids.length >= min && ids.length <= max;
  const issues = frames ? seriesIssues(frames) : [];
  const blocked = frames ? mergeBlock(frames, mode) : null;
  const fraction = !progress ? 0 : progress.stage === 'fetch' ? 0 : progress.fraction;
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" allowSwipeDismissal={!running} onRequestClose={running ? undefined : onClose}>
      <View style={styles.root} testID="merge-sheet">
        <Text style={[type.title, { color: color.text }]}>{de.merge.title}</Text>
        <Text style={[type.caption, { color: color.textSecondary }]}>{de.merge.mode}</Text>
        <View pointerEvents={running ? 'none' : 'auto'} style={{ opacity: running ? 0.5 : 1 }}>
          <Segmented options={MODES} value={mode} onChange={setMode} label={de.merge.mode} />
        </View>
        <Text style={[type.caption, { color: color.textSecondary }]}>{de.merge.modeHint[mode]}</Text>
        <Text testID="merge-frames" style={[type.callout, { color: inRange ? color.text : color.danger }]}>
          {de.merge.frames(ids.length)}{inRange ? '' : `. ${de.merge.framesRange(min, max)}`}
        </Text>
        {issues.length > 0 && (
          <View testID="merge-warning" style={styles.warning} accessibilityRole="alert">
            {issues.map((i) => (
              <Text key={i} style={[type.caption, { color: color.text }]}>{de.merge.warnings[i]}</Text>
            ))}
            <Text style={[type.caption, { color: color.textSecondary }]}>{de.merge.warningTail}</Text>
          </View>
        )}
        {blocked && <Text testID="merge-blocked" style={[type.caption, { color: color.danger }]}>{de.merge.blocked[blocked]}</Text>}
        <Text style={[type.caption, { color: color.textSecondary }]}>{de.merge.longHint}</Text>
        {running && (
          <View style={{ gap: space.xs }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${fraction * 100}%` }]} />
            </View>
            <Text testID="merge-progress" style={[type.value, { color: color.textSecondary, textAlign: 'center' }]}>
              {progress.stage === 'fetch' ? de.merge.fetching(progress.done + 1, progress.total) : de.merge.merging(Math.round(fraction * 100))}
            </Text>
          </View>
        )}
        <View style={styles.actions}>
          {running ? (
            <PrimaryButton testID="merge-cancel" variant="secondary" label={de.common.cancel} onPress={cancel} flex />
          ) : (
            <>
              <PrimaryButton testID="merge-close" variant="secondary" label={de.common.cancel} onPress={onClose} flex />
              <PrimaryButton testID="merge-run" label={de.merge.start} onPress={() => void run()} disabled={!frames || !frames.length || !inRange || !!blocked} flex />
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.surface, padding: space.lg, gap: space.sm },
  warning: { backgroundColor: color.surfaceRaised, borderRadius: radius.md, padding: space.sm, gap: space.xxs },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: color.surfaceRaised, overflow: 'hidden' },
  fill: { height: 6, borderRadius: radius.pill, backgroundColor: color.accent },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
});
