import * as Haptics from 'expo-haptics';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import de from '@/i18n/de';
import { formatNumber, formatSigned, spokenSigned } from '@/design/format';
import { color, motion, radius, space, type } from '@/design/tokens';

const THUMB = 24;
const BUBBLE_W = 64;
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
  testID?: string;
  /** Appended to the shown value, e.g. '%'. */
  unit?: string;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Bipolar slider (min < 0) with a detent at 0 (snap + selection tick), or one-sided slider (min >= 0) filling from the left.
 * Value bubble while dragging, double-tap label to reset, VoiceOver adjustable.
 */
export function Slider({ label, value, min, max, step, decimals = 0, onChange, onCommit, onReset, testID, unit = '' }: Props) {
  const bipolar = min < 0;
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const atZero = useRef(value === 0);
  const span = max - min;
  const usable = Math.max(1, width - THUMB);
  const pos = ((value - min) / span) * usable;
  const zeroPos = bipolar ? ((0 - min) / span) * usable : 0;
  const shown = (v: number) => (bipolar ? formatSigned(v, decimals) : formatNumber(v, decimals)) + unit;

  const fromX = (x: number) => {
    const raw = min + (clamp(x - THUMB / 2, 0, usable) / usable) * span;
    const snap = bipolar ? Math.abs(raw) < DETENT * span : raw - min < DETENT * span;
    const next = snap ? (bipolar ? 0 : min) : clamp(Math.round(raw / step) * step, min, max);
    if (next === 0 && bipolar && !atZero.current) void Haptics.selectionAsync();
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
  const bubbleLeft = clamp(pos + THUMB / 2 - BUBBLE_W / 2, 0, Math.max(0, width - BUBBLE_W));
  const fillLeft = Math.min(pos, zeroPos) + THUMB / 2;
  const fillWidth = Math.abs(pos - zeroPos);

  return (
    <View
      testID={testID}
      style={styles.root}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: bipolar ? spokenSigned(value, decimals) : `${formatNumber(value, decimals)}${unit}` }}
      accessibilityHint={de.editor.resetValue}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={nudge}
    >
      <GestureDetector gesture={doubleTap}>
        <View style={styles.labelRow}>
          <Text style={[type.callout, { color: color.text }]}>{label}</Text>
          <Text style={[type.value, { color: active ? color.text : color.textSecondary }]}>{shown(value)}</Text>
        </View>
      </GestureDetector>
      <GestureDetector gesture={pan}>
        <View style={styles.touch} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          <View style={styles.track} />
          <View style={[styles.fill, { left: fillLeft, width: fillWidth, backgroundColor: active ? color.accent : 'transparent' }]} />
          {bipolar && <View style={[styles.zeroTick, { left: zeroPos + THUMB / 2 - 1 }]} />}
          <View style={[styles.thumb, { left: pos }, dragging && { transform: [{ scale: 1.15 }] }]} />
          {dragging && (
            <Animated.View entering={FadeIn.duration(motion.fast)} exiting={FadeOut.duration(motion.fast)} style={[styles.bubble, { left: bubbleLeft }]} pointerEvents="none">
              <Text style={[type.value, { color: color.text }]}>{shown(value)}</Text>
            </Animated.View>
          )}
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
  bubble: { position: 'absolute', top: 10 - 28 - space.xxs, width: BUBBLE_W, height: 28, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: color.surfaceRaised, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  thumb: { position: 'absolute', top: 10, width: THUMB, height: THUMB, borderRadius: radius.pill, backgroundColor: color.text },
});
