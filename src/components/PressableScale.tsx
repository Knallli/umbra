/* eslint-disable react-hooks/immutability -- Reanimated shared values are written from worklets and handlers by design */
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Pressable with spring scale feedback (none with Reduce Motion). Style goes to the animated outer view. */
export function PressableScale({ scale = 0.97, style, onPressIn, onPressOut, ...props }: Omit<PressableProps, 'style'> & { scale?: number; style?: StyleProp<ViewStyle> }) {
  const s = useSharedValue(1);
  const reduce = useReducedMotion();
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <AnimatedPressable
      {...props}
      onPressIn={(e) => {
        if (!reduce) s.value = withSpring(scale, { damping: 20, stiffness: 400 });
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        s.value = withSpring(1, { damping: 18, stiffness: 300 });
        onPressOut?.(e);
      }}
      style={[style, anim]}
    />
  );
}
