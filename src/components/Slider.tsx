import * as Haptics from 'expo-haptics';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import de from '@/i18n/de';
import { formatSigned, spokenSigned } from '@/design/format';
import { color, radius, type } from '@/design/tokens';

const THUMB = 24;
const DETENT = 0.02; // snap zone around 0, as a fraction of the range

type Props = {
  label: string;
  value: number;
  min: number;
  max: number;
  /** Rounding step for drag values. */
  step: number;
  decimals?: 0 | 1 | 2;
  /** Called on every drag move (no history entry). */
  onChange: (v: number) => void;
  /** Called once when the drag ends (creates the history entry). */
  onCommit: () => void;
  /** Double-tap on the label. Must apply and commit the neutral value. */
  onReset: () => void;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Bipolar slider with a detent at 0 (snap + selection tick), double-tap label to reset, VoiceOver adjustable. */
export function Slider({ label, value, min, max, step, decimals = 0, onChange, onCommit, onReset }: Props) {
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const atZero = useRef(value === 0);
  const span = max - min;
  const usable = Math.max(1, width - THUMB);
  const pos = ((value - min) / span) * usable;
  const zeroPos = ((0 - min) / span) * usable;

  const fromX = (x: number) => {
    const raw = min + (clamp(x - THUMB / 2, 0, usable) / usable) * span;
    const next = Math.abs(raw) < DETENT * span ? 0 : clamp(Math.round(raw / step) * step, min, max);
    if (next === 0 && !atZero.current) void Haptics.selectionAsync();
    atZero.current = next === 0;
    onChange(next);
  };

  const pan = usePanGesture({
    runOnJS: true,
    activeOffsetX: [-4, 4],
    failOffsetY: [-16, 16],
    onBegin: () => setDragging(true),
    onUpdate: (e) => fromX(e.x),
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
      atZero.current = true;
      onReset();
    },
  });

  const nudge = (e: AccessibilityActionEvent) => {
    const a11yStep = span / 20;
    const dir = e.nativeEvent.actionName === 'increment' ? 1 : -1;
    onChange(clamp(Math.round((value + dir * a11yStep) / step) * step, min, max));
    onCommit();
  };

  const active = dragging || value !== 0;
  const fillLeft = Math.min(pos, zeroPos) + THUMB / 2;
  const fillWidth = Math.abs(pos - zeroPos);

  return (
    <View
      style={styles.root}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: spokenSigned(value, decimals) }}
      accessibilityHint={de.editor.resetValue}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={nudge}
    >
      <GestureDetector gesture={doubleTap}>
        <View style={styles.labelRow}>
          <Text style={[type.callout, { color: color.text }]}>{label}</Text>
          <Text style={[type.value, { color: active ? color.text : color.textSecondary }]}>{formatSigned(value, decimals)}</Text>
        </View>
      </GestureDetector>
      <GestureDetector gesture={pan}>
        <View style={styles.touch} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          <View style={styles.track} />
          <View style={[styles.fill, { left: fillLeft, width: fillWidth, backgroundColor: active ? color.accent : 'transparent' }]} />
          <View style={[styles.zeroTick, { left: zeroPos + THUMB / 2 - 1 }]} />
          <View style={[styles.thumb, { left: pos }, dragging && { transform: [{ scale: 1.15 }] }]} />
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { minHeight: 64, justifyContent: 'center' },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 24 },
  touch: { height: 44, justifyContent: 'center' },
  track: { height: 4, borderRadius: radius.pill, backgroundColor: color.border },
  fill: { position: 'absolute', height: 4, borderRadius: radius.pill, top: 20 },
  zeroTick: { position: 'absolute', width: 2, height: 10, top: 17, backgroundColor: color.textTertiary, borderRadius: 1 },
  thumb: { position: 'absolute', top: 10, width: THUMB, height: THUMB, borderRadius: radius.pill, backgroundColor: color.text },
});
