import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useState, type Dispatch } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Slider } from '@/components/Slider';
import { color, space, type } from '@/design/tokens';
import type { HistoryAction } from '@/features/editor/history';
import type { LensBlur, Recipe } from '@/features/editor/recipe';
import { DEPTH_ID, useModels } from '@/features/models/useModel';
import de from '@/i18n/de';

const t = de.editor.blur;
const NEUTRAL_BLUR: LensBlur = { amount: 0, range: 50, focus: null };

/** State of the lens blur tool: the recipe values, the focus tap, and the depth model sheet (opened on first real use). */
export function useBlurTool({ recipe, dispatch, active }: { recipe: Recipe; dispatch: Dispatch<HistoryAction>; active: boolean }) {
  const lb = recipe.lensBlur ?? NEUTRAL_BLUR;
  const ready = useModels((s) => s.models[DEPTH_ID]?.phase === 'ready');
  const refresh = useModels((s) => s.refresh);
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    if (active) void refresh(DEPTH_ID);
  }, [active, refresh]);

  const write = (patch: Partial<LensBlur>, commit = true) => dispatch({ type: 'set', key: 'lensBlur', value: { ...lb, ...patch }, commit });
  const setAmount = (amount: number, commit = true) => (amount > 0 && !ready ? setSheet(true) : write({ amount }, commit));
  const tap = (x: number, y: number) => {
    if (!ready) return setSheet(true);
    void Haptics.selectionAsync();
    write({ focus: { x, y } });
  };
  const onReady = useCallback(() => setSheet(false), []);
  return { lb, sheet, closeSheet: () => setSheet(false), onReady, write, setAmount, tap };
}

export type BlurTool = ReturnType<typeof useBlurTool>;

export function BlurPanel({ tool, dispatch }: { tool: BlurTool; dispatch: Dispatch<HistoryAction> }) {
  const { lb } = tool;
  return (
    <View testID="blur-panel" style={styles.root}>
      <Slider
        testID="slider-blur-amount"
        label={t.amount}
        value={lb.amount}
        min={0}
        max={100}
        step={1}
        decimals={0}
        onChange={(v) => tool.setAmount(v, false)}
        onCommit={() => dispatch({ type: 'commit' })}
        onReset={() => tool.setAmount(0)}
      />
      <Slider
        testID="slider-blur-range"
        label={t.range}
        value={lb.range}
        min={0}
        max={100}
        step={1}
        decimals={0}
        onChange={(v) => tool.write({ range: v }, false)}
        onCommit={() => dispatch({ type: 'commit' })}
        onReset={() => tool.write({ range: NEUTRAL_BLUR.range })}
      />
      <Text style={styles.hint}>{t.hint}</Text>
      {lb.focus && <PrimaryButton testID="blur-autofocus" variant="secondary" label={t.autoFocus} onPress={() => tool.write({ focus: null })} />}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.xs },
  hint: { ...type.caption, color: color.textSecondary },
});
