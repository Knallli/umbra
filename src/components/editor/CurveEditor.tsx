import * as Haptics from 'expo-haptics';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { color, radius } from '@/design/tokens';
import type { CurvePoint } from '@/features/editor/recipe';
import de from '@/i18n/de';

const HIT = 24; // px radius for grabbing a point
const OFF = 24; // px outside the canvas that deletes the point
const MAX_POINTS = 8;
const GAP = 0.01;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Master curve on a square canvas (plain Views; react-native-svg is not installed).
 * Tap empty area adds a point, drag moves it, dragging it off the canvas removes it. End points are fixed.
 * ponytail: segments are straight lines; the engine's interpolation between points is smoother.
 */
export function CurveEditor({ curve, size, onChange, onCommit }: { curve: CurvePoint[]; size: number; onChange: (c: CurvePoint[]) => void; onCommit: () => void }) {
  const work = useRef<CurvePoint[]>(curve);
  const drag = useRef<{ idx: number; removing: boolean } | null>(null);
  const [active, setActive] = useState<{ idx: number; removing: boolean } | null>(null);

  const set = (idx: number, removing: boolean) => {
    drag.current = { idx, removing };
    setActive({ idx, removing });
  };

  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    onActivate: (e) => {
      let pts = curve;
      let idx = -1;
      for (let i = 1; i < pts.length - 1; i++) {
        if (Math.hypot(pts[i][0] * size - e.x, (1 - pts[i][1]) * size - e.y) < HIT) idx = i;
      }
      if (idx < 0 && pts.length < MAX_POINTS) {
        const p: CurvePoint = [clamp(e.x / size, GAP, 1 - GAP), clamp(1 - e.y / size, 0, 1)];
        const at = pts.findIndex((q) => q[0] > p[0]);
        if (at > 0 && Math.abs(pts[at - 1][0] - p[0]) > GAP && Math.abs(pts[at][0] - p[0]) > GAP) {
          pts = [...pts.slice(0, at), p, ...pts.slice(at)];
          idx = at;
          void Haptics.selectionAsync();
          onChange(pts);
        }
      }
      work.current = pts;
      if (idx > 0) set(idx, false);
    },
    onUpdate: (e) => {
      const d = drag.current;
      if (!d) return;
      const outside = e.x < -OFF || e.x > size + OFF || e.y < -OFF || e.y > size + OFF;
      if (outside !== d.removing) set(d.idx, outside);
      if (outside) return;
      const pts = work.current;
      const next: CurvePoint[] = pts.map((p, i) =>
        i === d.idx ? [clamp(e.x / size, pts[i - 1][0] + GAP, pts[i + 1][0] - GAP), clamp(1 - e.y / size, 0, 1)] : p,
      );
      work.current = next;
      onChange(next);
    },
    onFinalize: () => {
      const d = drag.current;
      if (d?.removing) onChange(work.current.filter((_, i) => i !== d.idx));
      drag.current = null;
      setActive(null);
      onCommit();
    },
  });

  const px = curve.map(([x, y]) => [x * size, (1 - y) * size] as const);
  return (
    <GestureDetector gesture={pan}>
      <View
        style={[styles.canvas, { width: size, height: size }]}
        accessible
        accessibilityLabel={de.editor.curveCanvas}
        accessibilityHint={de.editor.curveHint}
      >
        {[0.25, 0.5, 0.75].map((f) => (
          <View key={`v${f}`} style={[styles.grid, { left: f * size, top: 0, width: StyleSheet.hairlineWidth, height: size }]} />
        ))}
        {[0.25, 0.5, 0.75].map((f) => (
          <View key={`h${f}`} style={[styles.grid, { top: f * size, left: 0, height: StyleSheet.hairlineWidth, width: size }]} />
        ))}
        {px.slice(1).map(([x, y], i) => {
          const [x0, y0] = px[i];
          const len = Math.hypot(x - x0, y - y0);
          return (
            <View
              key={`s${i}`}
              style={[styles.segment, { width: len, left: (x + x0) / 2 - len / 2, top: (y + y0) / 2 - 1, transform: [{ rotate: `${Math.atan2(y - y0, x - x0)}rad` }] }]}
            />
          );
        })}
        {px.map(([x, y], i) => {
          const on = active?.idx === i;
          const end = i === 0 || i === px.length - 1;
          return (
            <View
              key={`p${i}`}
              style={[
                styles.point,
                { left: x - 8, top: y - 8 },
                end && { backgroundColor: color.textTertiary },
                on && { backgroundColor: active.removing ? color.danger : color.accent, transform: [{ scale: 1.3 }] },
              ]}
            />
          );
        })}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  canvas: { backgroundColor: color.surfaceRaised, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  grid: { position: 'absolute', backgroundColor: color.border },
  segment: { position: 'absolute', height: 2, backgroundColor: color.text },
  point: { position: 'absolute', width: 16, height: 16, borderRadius: radius.pill, backgroundColor: color.text },
});
