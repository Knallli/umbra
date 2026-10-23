import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { color } from '@/design/tokens';
import de from '@/i18n/de';
import { moveRect, resizeRect, type Corner, type Rect } from './crop';

type Props = {
  /** Displayed image size in px; the overlay fills exactly this box. */
  width: number;
  height: number;
  rect: Rect;
  /** Pixel aspect to enforce, or null for free. */
  ratio: number | null;
  imageAspect: number;
  onChange: (r: Rect) => void;
  onCommit: () => void;
};

const CORNERS: Corner[] = ['tl', 'tr', 'bl', 'br'];

export function CropOverlay({ width, height, rect, ratio, imageAspect, onChange, onCommit }: Props) {
  const start = useRef<Rect>(rect);

  const body = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    onBegin: () => {
      start.current = rect;
    },
    onUpdate: (e) => onChange(moveRect(start.current, e.translationX / width, e.translationY / height)),
    onFinalize: onCommit,
  });

  const left = rect.x * width;
  const top = rect.y * height;
  const w = rect.w * width;
  const h = rect.h * height;

  return (
    <View style={{ width, height }} pointerEvents="box-none">
      <View style={[styles.dim, { left: 0, top: 0, width, height: top }]} pointerEvents="none" />
      <View style={[styles.dim, { left: 0, top: top + h, width, height: height - top - h }]} pointerEvents="none" />
      <View style={[styles.dim, { left: 0, top, width: left, height: h }]} pointerEvents="none" />
      <View style={[styles.dim, { left: left + w, top, width: width - left - w, height: h }]} pointerEvents="none" />
      <GestureDetector gesture={body}>
        <View style={[styles.frame, { left, top, width: w, height: h }]} accessible accessibilityLabel={de.editor.cropArea}>
          {[1 / 3, 2 / 3].map((f) => (
            <View key={`v${f}`} style={[styles.line, { left: f * w, top: 0, width: StyleSheet.hairlineWidth, height: h }]} pointerEvents="none" />
          ))}
          {[1 / 3, 2 / 3].map((f) => (
            <View key={`h${f}`} style={[styles.line, { top: f * h, left: 0, height: StyleSheet.hairlineWidth, width: w }]} pointerEvents="none" />
          ))}
        </View>
      </GestureDetector>
      {CORNERS.map((c) => (
        <Handle
          key={c}
          corner={c}
          x={left + (c === 'tr' || c === 'br' ? w : 0)}
          y={top + (c === 'bl' || c === 'br' ? h : 0)}
          rect={rect}
          width={width}
          height={height}
          ratio={ratio}
          imageAspect={imageAspect}
          onChange={onChange}
          onCommit={onCommit}
        />
      ))}
    </View>
  );
}

function Handle({ corner, x, y, rect, width, height, ratio, imageAspect, onChange, onCommit }: Props & { corner: Corner; x: number; y: number }) {
  const start = useRef({ rect, px: 0, py: 0 });
  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    onBegin: () => {
      const right = corner === 'tr' || corner === 'br';
      const bottom = corner === 'bl' || corner === 'br';
      start.current = { rect, px: rect.x + (right ? rect.w : 0), py: rect.y + (bottom ? rect.h : 0) };
    },
    onUpdate: (e) => {
      const s = start.current;
      onChange(resizeRect(s.rect, corner, s.px + e.translationX / width, s.py + e.translationY / height, ratio, imageAspect));
    },
    onFinalize: onCommit,
  });
  return (
    <GestureDetector gesture={pan}>
      <View style={[styles.handleHit, { left: x - 22, top: y - 22 }]} accessible={false}>
        <View style={styles.handle} />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  dim: { position: 'absolute', backgroundColor: color.overlay },
  frame: { position: 'absolute', borderWidth: 1, borderColor: color.text },
  line: { position: 'absolute', backgroundColor: color.text, opacity: 0.5 },
  handleHit: { position: 'absolute', width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 14, height: 14, backgroundColor: color.text, borderRadius: 2 },
});
