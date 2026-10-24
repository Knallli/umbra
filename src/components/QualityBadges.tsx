import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { color, motion, radius, space, type } from '@/design/tokens';
import { isBlurry } from '@/features/culling/score';
import de from '@/i18n/de';
import type { Culling } from '@/lib/db';
import { Icon } from './Icon';

/** Small culling pills for the viewer: soft focus, closed eyes, best frame of its burst. Renders nothing for unanalysed photos. */
export function QualityBadges({ culling }: { culling?: Culling | null }) {
  if (!culling) return null;
  const badges = ([
    isBlurry(culling.sharpness) && { id: 'blurry', label: de.culling.blurry, tint: color.danger },
    culling.eyesClosed > 0 && { id: 'eyes', label: de.culling.eyesClosed, tint: color.danger },
    !!culling.burstId && culling.burstBest && { id: 'best', label: de.culling.best, tint: color.accent },
  ] as (false | { id: string; label: string; tint: string })[]).filter((b) => !!b);
  if (!badges.length) return null;
  return (
    <View style={styles.row} pointerEvents="none">
      {badges.map((b) => b && (
        <Animated.View
          key={b.id}
          testID={`badge-${b.id}`}
          accessible
          accessibilityLabel={b.label}
          entering={FadeIn.duration(motion.base)}
          exiting={FadeOut.duration(motion.fast)}
          layout={LinearTransition.duration(motion.base)}
          style={styles.pill}
        >
          <Icon name={b.id === 'best' ? 'star.fill' : 'exclamationmark.triangle.fill'} size={12} tint={b.tint} />
          <Text style={[type.caption, { color: color.text }]}>{b.label}</Text>
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', gap: space.xs },
  pill: { flexDirection: 'row', alignItems: 'center', gap: space.xxs, backgroundColor: color.surfaceRaised, borderRadius: radius.pill, paddingHorizontal: space.xs, paddingVertical: space.xxs },
});
