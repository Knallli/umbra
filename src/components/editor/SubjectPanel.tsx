import { useState, type Dispatch } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Slider } from '@/components/Slider';
import { color, space, type } from '@/design/tokens';
import type { HistoryAction } from '@/features/editor/history';
import type { Recipe } from '@/features/editor/recipe';
import { MASK_KEYS, maskProps, updateSubject } from '@/features/editor/tools';
import de from '@/i18n/de';
import { Segmented } from './Segmented';

export type MaskStatus = 'loading' | 'none' | 'ready';

/** Local adjustments on the detected subject or on everything else (with background blur). */
export function SubjectPanel({ recipe, dispatch, status, onShowMask }: {
  recipe: Recipe; dispatch: Dispatch<HistoryAction>; status: MaskStatus; onShowMask: (side: 'fg' | 'bg') => void;
}) {
  const [side, setSide] = useState<'fg' | 'bg'>('fg');
  const cur = recipe.subject?.[side];

  if (status === 'loading' && !recipe.subject)
    return (
      <View style={styles.empty}>
        <ActivityIndicator color={color.text} />
        <Text style={styles.hint}>{de.editor.subject.searching}</Text>
      </View>
    );
  if (status === 'none' && !recipe.subject)
    return (
      <View style={styles.empty} testID="subject-empty">
        <Text style={[type.callout, { color: color.text }]}>{de.editor.subject.none}</Text>
        <Text style={styles.hint}>{de.editor.subject.noneHint}</Text>
      </View>
    );

  const keys = side === 'bg' ? [...MASK_KEYS, 'blur' as const] : MASK_KEYS;
  const setValue = (key: string, value: number, commit: boolean) =>
    dispatch({ type: 'set', key: 'subject', value: updateSubject(recipe.subject, side, key, value), commit });
  return (
    <>
      <Segmented
        testID="subject-side"
        value={side}
        onChange={(s) => {
          setSide(s);
          onShowMask(s);
        }}
        options={[{ id: 'fg', label: de.editor.subject.fg }, { id: 'bg', label: de.editor.subject.bg }]}
      />
      {keys.map((key) => (
        <Slider
          key={`${side}-${key}`}
          testID={`slider-subject-${side}-${key}`}
          label={de.editor.sliders[key]}
          value={(cur as Record<string, number> | undefined)?.[key] ?? 0}
          {...maskProps(key)}
          onChange={(v) => setValue(key, v, false)}
          onCommit={() => dispatch({ type: 'commit' })}
          onReset={() => setValue(key, 0, true)}
        />
      ))}
      <PrimaryButton testID="subject-show-mask" variant="ghost" label={de.editor.subject.showMask} onPress={() => onShowMask(side)} />
    </>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', gap: space.xs, paddingVertical: space.lg },
  hint: { ...type.caption, color: color.textSecondary, textAlign: 'center' },
});
