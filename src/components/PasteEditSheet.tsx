import * as Haptics from 'expo-haptics';
import { useRef, useState } from 'react';
import { Alert, Modal, StyleSheet, Switch, Text, View } from 'react-native';
import { PrimaryButton } from '@/components/PrimaryButton';
import { color, radius, space, type } from '@/design/tokens';
import { useEditClipboard } from '@/features/editor/clipboard';
import { SYNC_GROUPS, type SyncGroup } from '@/features/editor/sync';
import { applyEditToMany } from '@/features/export/export';
import de from '@/i18n/de';

/** Pastes the copied edit (ADR 0013) onto `ids`: choose groups, optionally re-meter per photo, progress with cancel. */
export function PasteEditSheet({ visible, ids, onClose, onDone }: { visible: boolean; ids: string[]; onClose: () => void; onDone: () => void }) {
  const clip = useEditClipboard((s) => s.clip);
  const [groups, setGroups] = useState<Set<SyncGroup>>(new Set(SYNC_GROUPS));
  const [remeter, setRemeter] = useState(true);
  const [done, setDone] = useState<number | null>(null); // null = not running
  const signal = useRef({ cancelled: false });

  const toggle = (g: SyncGroup) =>
    setGroups((prev) => {
      const next = new Set(prev);
      if (!next.delete(g)) next.add(g);
      return next;
    });

  const run = async () => {
    if (!clip) return;
    signal.current = { cancelled: false };
    setDone(0);
    const r = await applyEditToMany(ids, clip, SYNC_GROUPS.filter((g) => groups.has(g)), remeter, { onProgress: setDone, signal: signal.current });
    setDone(null);
    void Haptics.notificationAsync(r.failed.length ? Haptics.NotificationFeedbackType.Error : Haptics.NotificationFeedbackType.Success);
    if (r.failed.length) Alert.alert(de.common.error, de.library.pasteFailed(r.failed.length, r.failed[0].error));
    else if (r.cancelled) Alert.alert(de.library.pasteTitle, de.library.pasteCancelled(r.done));
    if (!r.failed.length) onDone();
    onClose();
  };

  const running = done !== null;
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={running ? undefined : onClose}>
      <View style={styles.root} testID="paste-sheet">
        <Text style={[type.title, { color: color.text }]}>{de.library.pasteTitle}</Text>
        {SYNC_GROUPS.map((g) => (
          <View key={g} style={styles.row}>
            <Text style={[type.callout, { color: color.text, flex: 1 }]}>{de.library.pasteGroups[g]}</Text>
            <Switch testID={`paste-${g}`} value={groups.has(g)} onValueChange={() => toggle(g)} disabled={running} trackColor={{ true: color.accent, false: color.border }} accessibilityLabel={de.library.pasteGroups[g]} />
          </View>
        ))}
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={[type.callout, { color: color.text }]}>{de.library.pasteRemeter}</Text>
            <Text style={[type.caption, { color: color.textSecondary }]}>{de.library.pasteRemeterHint}</Text>
          </View>
          <Switch testID="paste-remeter" value={remeter} onValueChange={setRemeter} disabled={running} trackColor={{ true: color.accent, false: color.border }} accessibilityLabel={de.library.pasteRemeter} />
        </View>
        {running && (
          <View style={{ gap: space.xs }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: ids.length, now: done }}>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${(done / Math.max(1, ids.length)) * 100}%` }]} />
            </View>
            <Text testID="paste-progress" style={[type.value, { color: color.textSecondary, textAlign: 'center' }]}>{de.library.pasteProgress(done, ids.length)}</Text>
          </View>
        )}
        <View style={styles.actions}>
          {running ? (
            <PrimaryButton testID="paste-cancel" variant="secondary" label={de.common.cancel} onPress={() => (signal.current.cancelled = true)} flex />
          ) : (
            <>
              <PrimaryButton testID="paste-close" variant="secondary" label={de.common.cancel} onPress={onClose} flex />
              <PrimaryButton testID="paste-run" label={de.library.pasteRun(ids.length)} onPress={() => void run()} disabled={!clip || !groups.size || !ids.length} flex />
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.surface, padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: color.surfaceRaised, overflow: 'hidden' },
  fill: { height: 6, borderRadius: radius.pill, backgroundColor: color.accent },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
});
