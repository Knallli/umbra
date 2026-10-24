import * as Haptics from 'expo-haptics';
import { useState, type Dispatch } from 'react';
import { StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import { Slider } from '@/components/Slider';
import { color, radius, space, type } from '@/design/tokens';
import type { HistoryAction } from '@/features/editor/history';
import type { GradeWheel, Recipe } from '@/features/editor/recipe';
import de from '@/i18n/de';

type Wheel = 'shadows' | 'midtones' | 'highlights';
const WHEELS: Wheel[] = ['shadows', 'midtones', 'highlights'];
const RING_DOTS = 24;
const DOT = 7;
const HANDLE = 22;

const hueColor = (h: number, l = 55) => `hsl(${Math.round(h)}, 100%, ${l}%)`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Compact hue/saturation wheel: a dotted hue ring (plain Views) around a disc; drag the handle for hue (angle) and saturation (distance). */
function ColorWheel({ wheel, size, name, testID, onChange, onCommit, onReset }: {
  wheel: GradeWheel; size: number; name: string; testID: string;
  onChange: (w: GradeWheel) => void; onCommit: () => void; onReset: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const c = size / 2;
  const ringR = c - DOT;
  const discR = ringR - DOT - HANDLE / 2 + 4;

  const fromXY = (x: number, y: number) => {
    const dx = x - c;
    const dy = y - c;
    const hue = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    const sat = clamp((Math.hypot(dx, dy) / discR) * 100, 0, 100);
    onChange({ hue: Math.round(hue), sat: Math.round(sat) });
  };
  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    onBegin: () => setDragging(true),
    onActivate: (e) => {
      void Haptics.selectionAsync();
      fromXY(e.x, e.y);
    },
    onUpdate: (e) => fromXY(e.x, e.y),
    onFinalize: () => {
      setDragging(false);
      onCommit();
    },
  });
  const doubleTap = useTapGesture({
    runOnJS: true,
    numberOfTaps: 2,
    onActivate: () => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onReset();
    },
  });

  const a = (wheel.hue * Math.PI) / 180;
  const r = (wheel.sat / 100) * discR;
  const hx = c + r * Math.sin(a);
  const hy = c - r * Math.cos(a);

  const act = (e: AccessibilityActionEvent) => {
    const n = e.nativeEvent.actionName;
    if (n === 'increment' || n === 'decrement') onChange({ ...wheel, sat: clamp(wheel.sat + (n === 'increment' ? 5 : -5), 0, 100) });
    else onChange({ ...wheel, hue: (wheel.hue + (n === 'hueUp' ? 15 : -15) + 360) % 360 });
    onCommit();
  };

  return (
    <View
      testID={testID}
      style={{ width: size, alignItems: 'center', gap: space.xxs }}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={name}
      accessibilityValue={{ text: `${de.editor.grading.hue} ${Math.round(wheel.hue)}, ${de.editor.grading.intensity} ${Math.round(wheel.sat)}` }}
      accessibilityHint={de.editor.resetValue}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'hueUp', label: de.editor.grading.hueUp }, { name: 'hueDown', label: de.editor.grading.hueDown }]}
      onAccessibilityAction={act}
    >
      <GestureDetector gesture={pan}>
        <View collapsable={false} style={{ width: size, height: size }}>
          <View style={[styles.disc, { left: c - discR - 4, top: c - discR - 4, width: 2 * discR + 8, height: 2 * discR + 8 }]} />
          {Array.from({ length: RING_DOTS }, (_, i) => {
            const h = (i * 360) / RING_DOTS;
            const t = (h * Math.PI) / 180;
            return <View key={i} style={[styles.dot, { left: c + ringR * Math.sin(t) - DOT / 2, top: c - ringR * Math.cos(t) - DOT / 2, backgroundColor: hueColor(h) }]} />;
          })}
          <View style={[styles.center, { left: c - 2, top: c - 2 }]} />
          <View
            style={[
              styles.handle,
              { left: hx - HANDLE / 2, top: hy - HANDLE / 2, backgroundColor: wheel.sat > 0 ? hueColor(wheel.hue, 50) : 'transparent' },
              dragging && { transform: [{ scale: 1.2 }] },
            ]}
          />
        </View>
      </GestureDetector>
      <GestureDetector gesture={doubleTap}>
        <View collapsable={false} style={styles.caption}>
          <Text style={[type.callout, { color: wheel.sat > 0 ? color.text : color.textSecondary }]}>{name}</Text>
          <Text style={[type.value, { color: color.textTertiary }]}>{wheel.sat > 0 ? `${Math.round(wheel.hue)}° · ${Math.round(wheel.sat)}` : '–'}</Text>
        </View>
      </GestureDetector>
    </View>
  );
}

/** Color grading: three wheels (shadows, midtones, highlights) and the balance between shadows and highlights. */
export function GradingPanel({ recipe, dispatch, width }: { recipe: Recipe; dispatch: Dispatch<HistoryAction>; width: number }) {
  const size = Math.floor((width - 2 * space.sm) / 3);
  const set = (w: Wheel, v: GradeWheel, commit: boolean) =>
    dispatch({ type: 'patch', patch: { grading: { ...recipe.grading, [w]: v } }, commit });
  return (
    <View style={{ gap: space.xs }}>
      <View style={styles.wheels}>
        {WHEELS.map((w) => (
          <ColorWheel
            key={w}
            testID={`wheel-${w}`}
            wheel={recipe.grading[w]}
            size={size}
            name={de.editor.grading[w]}
            onChange={(v) => set(w, v, false)}
            onCommit={() => dispatch({ type: 'commit' })}
            onReset={() => set(w, { hue: 0, sat: 0 }, true)}
          />
        ))}
      </View>
      <Slider
        testID="slider-balance"
        label={de.editor.sliders.balance}
        value={recipe.grading.balance}
        min={-100}
        max={100}
        step={1}
        onChange={(v) => dispatch({ type: 'patch', patch: { grading: { ...recipe.grading, balance: v } }, commit: false })}
        onCommit={() => dispatch({ type: 'commit' })}
        onReset={() => dispatch({ type: 'patch', patch: { grading: { ...recipe.grading, balance: 0 } }, commit: true })}
      />
      <Text style={styles.hint}>{de.editor.grading.hint}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wheels: { flexDirection: 'row', justifyContent: 'space-between' },
  disc: { position: 'absolute', borderRadius: radius.pill, backgroundColor: color.surfaceRaised },
  dot: { position: 'absolute', width: DOT, height: DOT, borderRadius: radius.pill },
  center: { position: 'absolute', width: 4, height: 4, borderRadius: radius.pill, backgroundColor: color.textTertiary },
  handle: { position: 'absolute', width: HANDLE, height: HANDLE, borderRadius: radius.pill, borderWidth: 2, borderColor: color.text },
  caption: { alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  hint: { ...type.caption, color: color.textTertiary, textAlign: 'center' },
});
