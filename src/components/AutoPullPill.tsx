import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { color, motion, radius, space, type } from '@/design/tokens';
import { cancelAutoPull, useAutoPull } from '@/features/camera/autopull';
import de from '@/i18n/de';

/** Non-blocking status of the automatic camera pull, with cancel. Renders nothing while idle. */
export function AutoPullPill() {
  const { phase, total, done } = useAutoPull();
  if (phase === 'idle') return null;
  const text = phase === 'connecting' || total === 0 ? de.autoPull.connecting : de.autoPull.pulling(total, done);
  return (
    <Animated.View entering={FadeIn.duration(motion.base)} exiting={FadeOut.duration(motion.base)} style={styles.wrap}>
      <View style={styles.pill} testID="autopull-status" accessibilityLiveRegion="polite" accessibilityLabel={text}>
        <ActivityIndicator size="small" color={color.accent} />
        <Text style={styles.text} numberOfLines={1}>{text}</Text>
        <Pressable testID="autopull-cancel" accessibilityRole="button" accessibilityLabel={de.autoPull.cancel} onPress={cancelAutoPull} hitSlop={space.xs}>
          <Text style={styles.cancel}>{de.autoPull.cancel}</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: space.md, paddingBottom: space.xs },
  pill: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', backgroundColor: color.surfaceRaised, borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: space.xs },
  text: { ...type.value, color: color.text, flexShrink: 1 },
  cancel: { ...type.callout, color: color.accent },
});
