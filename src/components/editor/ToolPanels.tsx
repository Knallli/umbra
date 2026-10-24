import { useState, type Dispatch } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { PressableScale } from '@/components/PressableScale';
import { Slider } from '@/components/Slider';
import { color, radius, space, type } from '@/design/tokens';
import { HSL_BANDS, type Aspect, type HslBand, type Recipe, type SliderKey } from '@/features/editor/recipe';
import type { HistoryAction } from '@/features/editor/history';
import { sliderProps, TOOL_SLIDERS } from '@/features/editor/tools';
import de from '@/i18n/de';
import { BAND_COLOR } from './bands';
import { CurveEditor } from './CurveEditor';
import { Segmented } from './Segmented';

type Dispatcher = Dispatch<HistoryAction>;
type PanelProps = { recipe: Recipe; dispatch: Dispatcher };

function Sliders({ keys, recipe, dispatch }: PanelProps & { keys: readonly SliderKey[] }) {
  return keys.map((key) => (
    <Slider
      key={key}
      testID={`slider-${key}`}
      label={de.editor.sliders[key]}
      value={recipe[key]}
      {...sliderProps(key)}
      onChange={(value) => dispatch({ type: 'set', key, value, commit: false })}
      onCommit={() => dispatch({ type: 'commit' })}
      onReset={() => dispatch({ type: 'set', key, value: 0, commit: true })}
    />
  ));
}

export const LightPanel = (p: PanelProps) => <Sliders {...p} keys={TOOL_SLIDERS.light} />;
export const EffectsPanel = (p: PanelProps) => <Sliders {...p} keys={TOOL_SLIDERS.effects} />;
export const DetailsPanel = (p: PanelProps) => <Sliders {...p} keys={TOOL_SLIDERS.details} />;

function HslSliders({ recipe, dispatch }: PanelProps) {
  const [band, setBand] = useState<HslBand>('red');
  const cur = recipe.hsl[band];
  const field = (k: 'h' | 's' | 'l', label: string) => (
    <Slider
      key={`${band}-${k}`}
      testID={`slider-hsl-${k}`}
      label={label}
      value={cur[k]}
      min={-100}
      max={100}
      step={1}
      onChange={(v) => dispatch({ type: 'patch', patch: { hsl: { [band]: { ...cur, [k]: v } } }, commit: false })}
      onCommit={() => dispatch({ type: 'commit' })}
      onReset={() => dispatch({ type: 'patch', patch: { hsl: { [band]: { ...cur, [k]: 0 } } }, commit: true })}
    />
  );
  return (
    <>
      <View style={styles.bands}>
        {HSL_BANDS.map((b) => {
          const edited = recipe.hsl[b].h !== 0 || recipe.hsl[b].s !== 0 || recipe.hsl[b].l !== 0;
          return (
            <PressableScale
              key={b}
              testID={`hsl-band-${b}`}
              accessibilityRole="button"
              accessibilityLabel={de.editor.bands[b]}
              accessibilityValue={edited ? { text: de.editor.edited } : undefined}
              accessibilityState={{ selected: b === band }}
              onPress={() => setBand(b)}
              style={styles.bandHit}
            >
              <View style={[styles.band, { backgroundColor: BAND_COLOR[b] }, b === band && styles.bandOn]} />
              {edited && <View style={styles.bandEdited} />}
            </PressableScale>
          );
        })}
      </View>
      {field('h', de.editor.sliders.hue)}
      {field('s', de.editor.sliders.sat)}
      {field('l', de.editor.sliders.lum)}
    </>
  );
}

/** White balance, vibrance and saturation, with HSL (per color band) as a sub-mode. */
export function ColorPanel(p: PanelProps) {
  const [mode, setMode] = useState<'basic' | 'hsl'>('basic');
  return (
    <>
      <Segmented
        testID="color-mode"
        value={mode}
        onChange={setMode}
        options={[{ id: 'basic', label: de.editor.colorModes.basic }, { id: 'hsl', label: de.editor.colorModes.hsl }]}
      />
      {mode === 'basic' ? <Sliders {...p} keys={TOOL_SLIDERS.color} /> : <HslSliders {...p} />}
    </>
  );
}

export function CurvePanel({ recipe, dispatch, size }: PanelProps & { size: number }) {
  return (
    <View style={{ alignItems: 'center', gap: space.xs }}>
      <CurveEditor
        curve={recipe.curve}
        size={size}
        onChange={(value) => dispatch({ type: 'set', key: 'curve', value, commit: false })}
        onCommit={() => dispatch({ type: 'commit' })}
      />
      <Text style={styles.hint}>{de.editor.curveHint}</Text>
    </View>
  );
}

const ASPECTS: Aspect[] = ['free', 'original', '1:1', '4:5', '3:2', '16:9'];

export function CropPanel({ aspect, angle, onAspect, onAngle, onAngleCommit }: {
  aspect: Aspect; angle: number; onAspect: (a: Aspect) => void; onAngle: (v: number) => void; onAngleCommit: () => void;
}) {
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
        {ASPECTS.map((a) => (
          <PressableScale
            key={a}
            testID={`aspect-${a}`}
            accessibilityRole="button"
            accessibilityLabel={de.editor.aspects[a]}
            accessibilityState={{ selected: a === aspect }}
            onPress={() => onAspect(a)}
            style={[styles.chip, a === aspect && styles.chipOn]}
          >
            <Text style={[type.callout, { color: a === aspect ? color.text : color.textSecondary }]}>{de.editor.aspects[a]}</Text>
          </PressableScale>
        ))}
      </ScrollView>
      <Slider testID="slider-straighten" label={de.editor.sliders.straighten} value={angle} min={-45} max={45} step={0.5} decimals={1} onChange={onAngle} onCommit={onAngleCommit} onReset={() => { onAngle(0); onAngleCommit(); }} />
    </>
  );
}

const styles = StyleSheet.create({
  hint: { ...type.caption, color: color.textSecondary, textAlign: 'center' },
  bands: { flexDirection: 'row', justifyContent: 'space-between' },
  bandHit: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  band: { width: 24, height: 24, borderRadius: radius.pill },
  bandOn: { borderWidth: 2, borderColor: color.text, transform: [{ scale: 1.2 }] },
  bandEdited: { position: 'absolute', bottom: 2, width: 4, height: 4, borderRadius: radius.pill, backgroundColor: color.text },
  chip: { minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: color.surfaceRaised },
  chipOn: { borderWidth: 1, borderColor: color.text },
});
