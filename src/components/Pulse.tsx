import { SymbolView } from 'expo-symbols';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withTiming } from 'react-native-reanimated';
import type { SFSymbol } from 'sf-symbols-typescript';
import { radius } from '@/design/tokens';

const SIZE = 88;

function Ring({ delay, tint }: { delay: number; tint: string }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(delay, withRepeat(withTiming(1, { duration: 1800, easing: Easing.out(Easing.quad) }), -1));
    return () => cancelAnimation(t);
  }, [delay, t]);
  const style = useAnimatedStyle(() => ({ opacity: 0.35 * (1 - t.value), transform: [{ scale: 1 + t.value * 0.9 }] }));
  return <Animated.View style={[styles.ring, { borderColor: tint }, style]} />;
}

/** Round symbol tile; with `active` it sends out soft rings (static with Reduce Motion). */
export function Pulse({ symbol, tint, active }: { symbol: SFSymbol; tint: string; active?: boolean }) {
  const reduce = useReducedMotion();
  return (
    <View style={styles.wrap} accessible={false}>
      {active && !reduce && (
        <>
          <Ring delay={0} tint={tint} />
          <Ring delay={900} tint={tint} />
        </>
      )}
      <View style={[styles.disc, { backgroundColor: `${tint}2E` }]}>
        <SymbolView name={symbol} size={40} tintColor={tint} weight="regular" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: SIZE * 1.9, height: SIZE * 1.9, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  disc: { width: SIZE, height: SIZE, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: SIZE, height: SIZE, borderRadius: radius.pill, borderWidth: 2 },
});
