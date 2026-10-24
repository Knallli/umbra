import type { Scene } from 'image-engine';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Slider } from '@/components/Slider';
import { formatSigned } from '@/design/format';
import { color, radius, space, type } from '@/design/tokens';
import { SLIDER_KEYS, type Recipe, type RecipePatch } from '@/features/editor/recipe';
import { sliderProps } from '@/features/editor/tools';
import de from '@/i18n/de';

export type AutoState = { base: Recipe; patch: RecipePatch; strength: number };

/** One prominent Auto action, subject-aware metering, and (while the auto result is untouched) a strength slider. */
export function AutoPanel({ busy, state, recipe, scene, subject, nothing, onSubject, onAuto, onStrength, onStrengthCommit }: {
  busy: boolean;
  /** Set while the recipe still is the (scaled) auto result. */
  state: AutoState | null;
  recipe: Recipe;
  /** Scene found by the last Auto run. */
  scene: Scene | null;
  subject: boolean;
  nothing: boolean;
  onSubject: (v: boolean) => void;
  onAuto: () => void;
  onStrength: (v: number) => void;
  onStrengthCommit: () => void;
}) {
  const changes = state
    ? SLIDER_KEYS.filter((k) => Math.abs(recipe[k] - state.base[k]) >= 0.5 * 10 ** -sliderProps(k).decimals)
    : [];
  return (
    <View style={{ gap: space.sm }}>
      <PrimaryButton testID="auto-run" label={busy ? de.editor.autoRunning : state ? de.editor.autoAgain : de.editor.auto} busy={busy} onPress={onAuto} />
      {scene && <Text testID="auto-scene" style={[type.callout, { color: color.accent }]}>{de.editor.sceneDetected(de.editor.scenes[scene])}</Text>}
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={[type.callout, { color: color.text }]}>{de.editor.autoSubject}</Text>
          <Text style={styles.hint}>{de.editor.autoSubjectHint}</Text>
        </View>
        <Switch
          testID="auto-subject"
          value={subject}
          onValueChange={onSubject}
          trackColor={{ true: color.accent, false: color.border }}
          accessibilityLabel={de.editor.autoSubject}
        />
      </View>
      {state ? (
        <>
          <Slider
            testID="slider-auto-strength"
            label={de.editor.sliders.strength}
            value={state.strength}
            min={0}
            max={150}
            step={1}
            unit=" %"
            onChange={onStrength}
            onCommit={onStrengthCommit}
            onReset={() => {
              onStrength(100);
              onStrengthCommit();
            }}
          />
          <View style={styles.chips}>
            {changes.map((k) => (
              <View key={k} style={styles.chip}>
                <Text style={[type.caption, { color: color.textSecondary }]}>
                  {de.editor.sliders[k]} <Text style={{ color: color.text }}>{formatSigned(recipe[k] - state.base[k], sliderProps(k).decimals)}</Text>
                </Text>
              </View>
            ))}
          </View>
        </>
      ) : (
        <Text style={styles.hint}>{nothing ? de.editor.autoNothing : de.editor.autoHint}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  hint: { ...type.caption, color: color.textSecondary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chip: { paddingHorizontal: space.sm, paddingVertical: space.xxs, borderRadius: radius.pill, backgroundColor: color.surfaceRaised },
});
