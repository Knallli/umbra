import { StyleSheet, View } from 'react-native';
import type { Histogram as Data } from 'image-engine';
import { BAND_COLOR } from './bands';
import { color, radius, space } from '@/design/tokens';
import de from '@/i18n/de';

export type HistMode = 'luma' | 'rgb';
const BINS = 32; // the engine delivers 64; pairs are averaged to keep the view count low
const H = 44;
const W = 112;
const CLIP = 0.005; // fraction of pixels that lights the clipping marker

const down = (a: number[]) => Array.from({ length: BINS }, (_, i) => (a[2 * i] + a[2 * i + 1]) / 2);

function Bars({ bins, tint, blend }: { bins: number[]; tint: string; blend?: boolean }) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.bars, blend && { mixBlendMode: 'screen' }]}>
      {bins.map((v, i) => (
        <View key={i} style={{ flex: 1, height: Math.max(1, v * H), backgroundColor: tint }} />
      ))}
    </View>
  );
}

/** Compact luma or RGB histogram of the rendered preview, with clipping markers (blue = shadows, red = highlights). */
export function Histogram({ data, mode }: { data: Data | null; mode: HistMode }) {
  const clipS = (data?.clipShadows ?? 0) > CLIP;
  const clipH = (data?.clipHighlights ?? 0) > CLIP;
  return (
    <View style={styles.root} pointerEvents="none" accessible accessibilityLabel={de.editor.histogram.label} accessibilityValue={{ text: [clipS && de.editor.histogram.clipShadows, clipH && de.editor.histogram.clipHighlights].filter(Boolean).join(', ') || undefined }}>
      <View style={styles.plot}>
        {data && (mode === 'luma' ? (
          <Bars bins={down(data.luma)} tint={color.textSecondary} />
        ) : (
          <>
            <Bars bins={down(data.r)} tint={BAND_COLOR.red} blend />
            <Bars bins={down(data.g)} tint={BAND_COLOR.green} blend />
            <Bars bins={down(data.b)} tint={BAND_COLOR.blue} blend />
          </>
        ))}
      </View>
      <View style={[styles.clip, { left: space.xxs, backgroundColor: clipS ? BAND_COLOR.blue : color.border }]} />
      <View style={[styles.clip, { right: space.xxs, backgroundColor: clipH ? color.danger : color.border }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { width: W + 2 * space.xs, padding: space.xs, borderRadius: radius.sm, backgroundColor: color.overlay },
  plot: { width: W, height: H },
  bars: { flexDirection: 'row', alignItems: 'flex-end' },
  clip: { position: 'absolute', top: space.xxs, width: 6, height: 6, borderRadius: radius.pill },
});
