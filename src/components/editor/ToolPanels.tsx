import * as Haptics from 'expo-haptics';
import { useEffect, useState, type Dispatch } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Slider } from '@/components/Slider';
import { color, radius, space, type } from '@/design/tokens';
import { applyPreset, HSL_BANDS, type Aspect, type HslBand, type Recipe, type SliderKey } from '@/features/editor/recipe';
import type { HistoryAction } from '@/features/editor/history';
import { createPreset, listPresets, type Preset } from '@/features/library/repo';
import de from '@/i18n/de';
import { BAND_COLOR } from './bands';
import { CurveEditor } from './CurveEditor';

type Dispatcher = Dispatch<HistoryAction>;
type PanelProps = { recipe: Recipe; dispatch: Dispatcher };

const RANGE: Record<SliderKey, { min: number; max: number; step: number; decimals: 0 | 1 | 2 }> = {
  exposure: { min: -3, max: 3, step: 0.01, decimals: 2 },
  contrast: { min: -100, max: 100, step: 1, decimals: 0 },
  highlights: { min: -100, max: 100, step: 1, decimals: 0 },
  shadows: { min: -100, max: 100, step: 1, decimals: 0 },
  whites: { min: -100, max: 100, step: 1, decimals: 0 },
  blacks: { min: -100, max: 100, step: 1, decimals: 0 },
  temperature: { min: -100, max: 100, step: 1, decimals: 0 },
  tint: { min: -100, max: 100, step: 1, decimals: 0 },
  vibrance: { min: -100, max: 100, step: 1, decimals: 0 },
  saturation: { min: -100, max: 100, step: 1, decimals: 0 },
};

function Sliders({ keys, recipe, dispatch }: PanelProps & { keys: SliderKey[] }) {
  return keys.map((key) => (
    <Slider
      key={key}
      label={de.editor.sliders[key]}
      value={recipe[key]}
      {...RANGE[key]}
      onChange={(value) => dispatch({ type: 'set', key, value, commit: false })}
      onCommit={() => dispatch({ type: 'commit' })}
      onReset={() => dispatch({ type: 'set', key, value: 0, commit: true })}
    />
  ));
}

export function LightPanel(p: PanelProps) {
  const [more, setMore] = useState(false);
  return (
    <>
      <Sliders {...p} keys={['exposure', 'contrast', 'highlights', 'shadows']} />
      {more && <Sliders {...p} keys={['whites', 'blacks']} />}
      <PrimaryButton variant="ghost" label={more ? de.common.less : de.common.more} onPress={() => setMore((m) => !m)} />
    </>
  );
}

export const ColorPanel = (p: PanelProps) => <Sliders {...p} keys={['temperature', 'tint', 'vibrance', 'saturation']} />;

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
      <PrimaryButton variant="ghost" label={de.editor.curveReset} onPress={() => dispatch({ type: 'set', key: 'curve', value: [[0, 0], [1, 1]], commit: true })} />
    </View>
  );
}

export function HslPanel({ recipe, dispatch }: PanelProps) {
  const [band, setBand] = useState<HslBand>('red');
  const cur = recipe.hsl[band];
  const field = (k: 'h' | 's' | 'l', label: string) => (
    <Slider
      key={`${band}-${k}`}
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
        {HSL_BANDS.map((b) => (
          <Pressable
            key={b}
            accessibilityRole="button"
            accessibilityLabel={de.editor.bands[b]}
            accessibilityState={{ selected: b === band }}
            onPress={() => setBand(b)}
            style={styles.bandHit}
          >
            <View style={[styles.band, { backgroundColor: BAND_COLOR[b] }, b === band && styles.bandOn]} />
          </Pressable>
        ))}
      </View>
      {field('h', de.editor.sliders.hue)}
      {field('s', de.editor.sliders.sat)}
      {field('l', de.editor.sliders.lum)}
    </>
  );
}

const ASPECTS: Aspect[] = ['free', 'original', '1:1', '4:5', '3:2', '16:9'];

export function CropPanel({ aspect, angle, onAspect, onAngle, onAngleCommit, onReset }: {
  aspect: Aspect; angle: number; onAspect: (a: Aspect) => void; onAngle: (v: number) => void; onAngleCommit: () => void; onReset: () => void;
}) {
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
        {ASPECTS.map((a) => (
          <Pressable
            key={a}
            accessibilityRole="button"
            accessibilityLabel={de.editor.aspects[a]}
            accessibilityState={{ selected: a === aspect }}
            onPress={() => onAspect(a)}
            style={[styles.chip, a === aspect && styles.chipOn]}
          >
            <Text style={[type.callout, { color: a === aspect ? color.text : color.textSecondary }]}>{de.editor.aspects[a]}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <Slider label={de.editor.sliders.straighten} value={angle} min={-45} max={45} step={0.5} decimals={1} onChange={onAngle} onCommit={onAngleCommit} onReset={() => { onAngle(0); onAngleCommit(); }} />
      <PrimaryButton variant="ghost" label={de.editor.cropReset} onPress={onReset} />
    </>
  );
}

export function AutoPanel({ busy, onAuto, dispatch }: { busy: boolean; onAuto: () => void; dispatch: Dispatcher }) {
  return (
    <View style={{ gap: space.sm }}>
      <PrimaryButton label={busy ? de.editor.autoRunning : de.editor.auto} busy={busy} onPress={onAuto} />
      <PrimaryButton variant="secondary" label={de.editor.resetAll} onPress={() => dispatch({ type: 'reset' })} />
    </View>
  );
}

export function LooksPanel({ recipe, dispatch }: PanelProps) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let alive = true;
    void listPresets().then((p) => alive && setPresets(p));
    return () => {
      alive = false;
    };
  }, [rev]);

  const save = () =>
    Alert.prompt(de.editor.lookTitle, de.editor.lookMessage, [
      { text: de.common.cancel, style: 'cancel' },
      {
        text: de.common.save,
        onPress: (name?: string) =>
          void createPreset(name?.trim() || de.editor.lookDefault, { ...recipe, crop: null }).then(() => setRev((r) => r + 1)),
      },
    ], 'plain-text', de.editor.lookDefault, 'default', { userInterfaceStyle: 'dark' });

  return (
    <>
      {presets.length === 0 && <Text style={styles.hint}>{de.editor.looksEmpty}</Text>}
      {presets.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          accessibilityLabel={p.name}
          onPress={() => {
            void Haptics.selectionAsync();
            dispatch({ type: 'patch', patch: applyPreset(recipe, p.recipe), commit: true });
          }}
          style={({ pressed }) => [styles.look, pressed && { backgroundColor: color.surfaceRaised }]}
        >
          <Text style={[type.body, { color: color.text }]}>{p.name}</Text>
        </Pressable>
      ))}
      <PrimaryButton variant="secondary" label={de.editor.saveLook} onPress={save} />
    </>
  );
}

const styles = StyleSheet.create({
  hint: { ...type.caption, color: color.textSecondary, textAlign: 'center' },
  bands: { flexDirection: 'row', justifyContent: 'space-between' },
  bandHit: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  band: { width: 24, height: 24, borderRadius: radius.pill },
  bandOn: { borderWidth: 2, borderColor: color.text, transform: [{ scale: 1.2 }] },
  chip: { minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: color.surfaceRaised },
  chipOn: { borderWidth: 1, borderColor: color.text },
  look: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.sm, borderRadius: radius.sm },
});
