/* eslint-disable react-hooks/immutability -- Reanimated shared values are written from worklets and handlers by design */
import { Image } from 'expo-image';
import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { motion } from '@/design/tokens';

const MAX_SCALE = 6;
const DOUBLE_TAP_SCALE = 2.5;
const DOUBLE_TAP_MS = 300;
const clamp = (v: number, lo: number, hi: number) => {
  'worklet';
  return Math.min(hi, Math.max(lo, v));
};

type Props = {
  uri: string;
  recyclingKey: string;
  width: number;
  height: number;
  /** width / height of the photo; used to keep a zoomed photo's edges at the screen edges. */
  aspect: number;
  /** Only the visible page keeps its zoom; others snap back. */
  active: boolean;
  /** Parent's view of the zoom state (enables panning). */
  isZoomed: boolean;
  label: string;
  onZoomChange: (zoomed: boolean) => void;
  onTap: () => void;
};

/** Pinch, double-tap and pan zoom with damped (non-bouncy) edges. Single tap toggles the chrome. */
export function ZoomableImage({ uri, recyclingKey, width, height, aspect, active, isZoomed, label, onZoomChange, onTap }: Props) {
  const reduce = useReducedMotion();
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const zoomed = useSharedValue(false);

  // Fitted size of the photo inside the page; panning stops where its edge meets the screen edge.
  const fitW = Math.min(width, height * aspect);
  const fitH = Math.min(height, width / aspect);

  const animate = (v: number) => {
    'worklet';
    return reduce ? v : withTiming(v, { duration: motion.base, easing: Easing.out(Easing.cubic) });
  };

  const settle = () => {
    'worklet';
    const s = clamp(scale.value, 1, MAX_SCALE);
    const maxX = Math.max(0, (fitW * s - width) / 2);
    const maxY = Math.max(0, (fitH * s - height) / 2);
    scale.value = animate(s);
    tx.value = animate(s === 1 ? 0 : clamp(tx.value, -maxX, maxX));
    ty.value = animate(s === 1 ? 0 : clamp(ty.value, -maxY, maxY));
    const z = s > 1.01;
    if (z !== zoomed.value) {
      zoomed.value = z;
      scheduleOnRN(onZoomChange, z);
    }
  };

  const reset = () => {
    'worklet';
    scale.value = animate(1);
    tx.value = animate(0);
    ty.value = animate(0);
    if (zoomed.value) {
      zoomed.value = false;
      scheduleOnRN(onZoomChange, false);
    }
  };

  useEffect(() => {
    if (!active) {
      scale.value = 1;
      tx.value = 0;
      ty.value = 0;
      zoomed.value = false;
    }
  }, [active, scale, tx, ty, zoomed]);

  const pinch = usePinchGesture({
    onUpdate: (e) => {
      'worklet';
      const next = clamp(scale.value * e.scaleChange, 0.8, MAX_SCALE);
      // keep the point under the fingers fixed
      const k = 1 - next / scale.value;
      tx.value += (e.focalX - width / 2 - tx.value) * k;
      ty.value += (e.focalY - height / 2 - ty.value) * k;
      scale.value = next;
    },
    onDeactivate: () => {
      'worklet';
      settle();
    },
  });

  const pan = usePanGesture({
    enabled: active && isZoomed, // at scale 1 a pan would swallow the pager's swipe
    minPointers: 1,
    maxPointers: 2,
    onUpdate: (e) => {
      'worklet';
      if (scale.value <= 1) return;
      tx.value += e.changeX;
      ty.value += e.changeY;
    },
    onDeactivate: () => {
      'worklet';
      if (scale.value > 1) settle();
    },
  });

  const zoomAt = (x: number, y: number) => {
    if (scale.value > 1.01) return reset();
    const s = DOUBLE_TAP_SCALE;
    const maxX = Math.max(0, (fitW * s - width) / 2);
    const maxY = Math.max(0, (fitH * s - height) / 2);
    scale.value = animate(s);
    tx.value = animate(clamp((width / 2 - x) * (s - 1), -maxX, maxX));
    ty.value = animate(clamp((height / 2 - y) * (s - 1), -maxY, maxY));
    zoomed.value = true;
    onZoomChange(true);
  };

  // One tap gesture decides single vs double itself: the exclusive double/single composition never let the double win.
  const lastTap = useRef(0);
  const singleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(singleTimer.current), []);
  const tap = useTapGesture({
    runOnJS: true,
    onActivate: (e) => {
      const now = Date.now();
      if (now - lastTap.current < DOUBLE_TAP_MS) {
        lastTap.current = 0;
        clearTimeout(singleTimer.current);
        zoomAt(e.x, e.y);
      } else {
        lastTap.current = now;
        singleTimer.current = setTimeout(onTap, DOUBLE_TAP_MS);
      }
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, tap);

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }] }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={[{ width, height }, style]} accessible accessibilityRole="image" accessibilityLabel={label} accessibilityHint="">
        <Image source={{ uri }} recyclingKey={recyclingKey} cachePolicy="memory-disk" contentFit="contain" transition={0} style={StyleSheet.absoluteFill} />
      </Animated.View>
    </GestureDetector>
  );
}
