import * as Engine from 'image-engine';
import { useEffect } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { Icon } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { color, motion, radius, space, type } from '@/design/tokens';
import { formatMb, useModels } from '@/features/models/useModel';
import de from '@/i18n/de';

/** First-use sheet for an on-demand ML model: consent, progress, cancel, retry. Calls `onReady` once the model is usable. */
export function ModelSheet({ id, visible, onClose, onReady }: { id: string; visible: boolean; onClose: () => void; onReady: () => void }) {
  const entry = useModels((s) => s.models[id]);
  const { download, cancel, refresh } = useModels();
  const total = entry?.total || Engine.modelSpec(id).files.reduce((n, f) => n + f.bytes, 0);
  const downloading = entry?.phase === 'downloading';
  const fraction = downloading && total ? Math.min(1, entry.written / total) : 0;
  const bar = useAnimatedStyle(() => ({ width: withTiming(`${fraction * 100}%`, { duration: motion.fast }) }));

  useEffect(() => {
    if (visible) void refresh(id);
  }, [visible, id, refresh]);
  useEffect(() => {
    if (visible && entry?.phase === 'ready') onReady();
  }, [visible, entry?.phase, onReady]);

  const close = () => {
    if (downloading) cancel(id);
    onClose();
  };
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={styles.root} testID="model-sheet">
        <Icon name="sparkles" size={40} tint={color.accent} />
        <Text style={[type.title, styles.center]}>{de.editor.masks.model.title}</Text>
        <Text style={[type.callout, styles.body]}>{de.editor.masks.model.body(formatMb(total))}</Text>

        {downloading && (
          <View style={styles.progress} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}>
            <View style={styles.track}>
              <Animated.View style={[styles.fill, bar]} />
            </View>
            <Text style={[type.value, styles.body]} testID="model-progress">
              {fraction >= 1 ? de.editor.masks.model.preparing : de.editor.masks.model.progress(formatMb(entry.written), formatMb(total))}
            </Text>
          </View>
        )}
        {entry?.phase === 'error' && <Text style={[type.callout, styles.error]}>{de.editor.masks.model.failed} {entry.error}</Text>}

        <View style={styles.actions}>
          {downloading ? (
            <PrimaryButton testID="model-cancel" variant="secondary" label={de.editor.masks.model.cancel} onPress={() => cancel(id)} flex />
          ) : (
            <>
              <PrimaryButton testID="model-close" variant="secondary" label={de.editor.masks.model.cancel} onPress={close} flex />
              <PrimaryButton
                testID="model-download"
                label={entry?.phase === 'error' ? de.editor.masks.model.retry : de.editor.masks.model.download}
                onPress={() => void download(id)}
                flex
              />
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.surface, padding: space.lg, gap: space.md, alignItems: 'center', justifyContent: 'center' },
  center: { color: color.text, textAlign: 'center' },
  body: { color: color.textSecondary, textAlign: 'center' },
  error: { color: color.danger, textAlign: 'center' },
  progress: { alignSelf: 'stretch', gap: space.xs },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: color.surfaceRaised, overflow: 'hidden' },
  fill: { height: 6, borderRadius: radius.pill, backgroundColor: color.accent },
  actions: { flexDirection: 'row', gap: space.sm, alignSelf: 'stretch', marginTop: space.md },
});
