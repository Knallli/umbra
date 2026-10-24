import { type Dispatch } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { IconButton } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Slider } from '@/components/Slider';
import { color, motion, radius, space, type } from '@/design/tokens';
import type { HistoryAction } from '@/features/editor/history';
import { MASK_KEYS, maskProps } from '@/features/editor/tools';
import de from '@/i18n/de';
import { Segmented } from './Segmented';
import type { MaskTool } from './useMasks';

const t = de.editor.masks;

/** Tap-to-select masks: list, point mode, per-mask sliders and actions. */
export function MasksPanel({ tool, dispatch }: { tool: MaskTool; dispatch: Dispatch<HistoryAction> }) {
  const { masks, selected } = tool;
  const hint = tool.status === 'encoding' ? t.encoding : tool.status === 'working' ? t.working : tool.status === 'nothing' ? t.nothing
    : tool.status === 'failed' ? t.failed : tool.picking ? t.pickHint : selected ? t.editHint : '';
  const busy = tool.status === 'encoding' || tool.status === 'working';

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
        {masks.map((m) => (
          <Pressable
            key={m.id}
            testID={`mask-chip-${m.id}`}
            accessibilityRole="button"
            accessibilityLabel={m.name}
            accessibilityState={{ selected: m.id === tool.selectedId }}
            onPress={() => tool.select(m.id)}
            style={[styles.chip, m.id === tool.selectedId && styles.chipOn]}
          >
            <Text numberOfLines={1} style={[type.callout, { color: m.id === tool.selectedId ? color.accent : color.text }]}>{m.name}</Text>
          </Pressable>
        ))}
        <Pressable testID="mask-new" accessibilityRole="button" accessibilityLabel={t.newMask} onPress={tool.startNew} style={[styles.chip, tool.picking && styles.chipOn]}>
          <Text style={[type.callout, { color: color.accent }]}>+ {t.newMask}</Text>
        </Pressable>
      </ScrollView>

      {(hint || busy) && (
        <Animated.View entering={FadeIn.duration(motion.fast)} exiting={FadeOut.duration(motion.fast)} style={styles.hintRow}>
          {busy && <ActivityIndicator color={color.textSecondary} size="small" />}
          <Text testID="mask-hint" style={[type.caption, { color: tool.status === 'failed' || tool.status === 'nothing' ? color.danger : color.textSecondary }]}>{hint}</Text>
        </Animated.View>
      )}

      {!selected && !masks.length && !tool.picking && (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>{t.empty}</Text>
          <PrimaryButton testID="mask-new-empty" label={t.newMask} onPress={tool.startNew} />
        </View>
      )}

      {selected && (
        <Animated.View key={selected.id} entering={FadeIn.duration(motion.base)} layout={LinearTransition} style={styles.editor}>
          <Segmented
            testID="mask-point-mode"
            value={tool.subtract ? 'subtract' : 'add'}
            onChange={(v) => tool.setSubtract(v === 'subtract')}
            options={[{ id: 'add', label: t.add }, { id: 'subtract', label: t.subtract }]}
          />
          {MASK_KEYS.map((key) => (
            <Slider
              key={`${selected.id}-${key}`}
              testID={`slider-mask-${key}`}
              label={de.editor.sliders[key]}
              value={selected.adjust[key]}
              {...maskProps(key)}
              onChange={(v) => tool.update(selected.id, { adjust: { ...selected.adjust, [key]: v } }, false)}
              onCommit={() => dispatch({ type: 'commit' })}
              onReset={() => tool.update(selected.id, { adjust: { ...selected.adjust, [key]: 0 } })}
            />
          ))}
          <Slider
            key={`${selected.id}-feather`}
            testID="slider-mask-feather"
            label={de.editor.sliders.feather}
            value={selected.feather}
            min={0}
            max={100}
            step={1}
            decimals={0}
            onChange={(v) => tool.update(selected.id, { feather: v }, false)}
            onCommit={() => dispatch({ type: 'commit' })}
            onReset={() => tool.update(selected.id, { feather: 0 })}
          />
          <View style={styles.actions}>
            <IconButton testID="mask-invert" name="circle.lefthalf.filled.inverse" label={t.invert} selected={selected.invert} tint={selected.invert ? color.accent : color.textSecondary} onPress={() => tool.update(selected.id, { invert: !selected.invert })} />
            <IconButton testID="mask-overlay" name={tool.showOverlay ? 'eye' : 'eye.slash'} label={tool.showOverlay ? t.hideOverlay : t.showOverlay} onPress={() => tool.setShowOverlay(!tool.showOverlay)} />
            <IconButton testID="mask-rename" name="pencil" label={t.rename} onPress={() => tool.rename(selected)} />
            <IconButton testID="mask-duplicate" name="plus.square.on.square" label={t.duplicate} onPress={() => tool.duplicate(selected.id)} />
            <IconButton testID="mask-delete" name="trash" label={t.delete} tint={color.danger} onPress={() => tool.remove(selected.id)} />
          </View>
        </Animated.View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  chips: { gap: space.xs, paddingVertical: space.xxs },
  chip: { minHeight: 36, maxWidth: 180, paddingHorizontal: space.sm, justifyContent: 'center', borderRadius: radius.pill, backgroundColor: color.surfaceRaised, borderWidth: 1, borderColor: 'transparent' },
  chipOn: { borderColor: color.accent },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 20 },
  empty: { alignItems: 'center', gap: space.md, paddingVertical: space.md },
  emptyText: { ...type.caption, color: color.textSecondary, textAlign: 'center' },
  editor: { gap: space.xs },
  actions: { flexDirection: 'row', justifyContent: 'space-around' },
});
