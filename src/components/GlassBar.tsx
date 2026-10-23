import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { color, radius } from '@/design/tokens';

const glass = isLiquidGlassAvailable();

/** Floating chrome: Liquid Glass on iOS 26, a flat surface pill elsewhere. */
export function GlassBar({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return glass ? (
    <GlassView glassEffectStyle="regular" colorScheme="dark" tintColor={color.overlay} style={[styles.pill, style]}>
      {children}
    </GlassView>
  ) : (
    <View style={[styles.pill, styles.flat, style]}>{children}</View>
  );
}

const styles = StyleSheet.create({
  pill: { borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  flat: { backgroundColor: color.overlay, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border },
});
