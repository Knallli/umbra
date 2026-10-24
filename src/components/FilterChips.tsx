import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import type { SFSymbol } from 'sf-symbols-typescript';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { color, motion, radius, space, type } from '@/design/tokens';
import { PressableScale } from './PressableScale';

export type Chip<T extends string> = { value: T; label: string; count?: number; a11y: string };

function ChipView<T extends string>({ chip, selected, onPress }: { chip: Chip<T>; selected: boolean; onPress: () => void }) {
  const v = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    v.value = withTiming(selected ? 1 : 0, { duration: motion.base });
  }, [selected, v]);
  const bg = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(v.value, [0, 1], [color.surface, color.accent]) }));
  const label = useAnimatedStyle(() => ({ color: interpolateColor(v.value, [0, 1], [color.text, color.onAccent]) }));
  const count = useAnimatedStyle(() => ({ color: interpolateColor(v.value, [0, 1], [color.textSecondary, color.onAccent]) }));
  return (
    <PressableScale testID={`chip-${chip.value}`} accessibilityRole="button" accessibilityLabel={chip.a11y} accessibilityState={{ selected }} hitSlop={4} onPress={onPress} scale={0.94}>
      <Animated.View style={[styles.chip, bg]}>
        <Animated.Text style={[styles.label, label]}>{chip.label}</Animated.Text>
        {chip.count !== undefined && <Animated.Text style={[styles.count, count]}>{chip.count}</Animated.Text>}
      </Animated.View>
    </PressableScale>
  );
}

/** Horizontally scrolling single-select chips; the selection fades between surface and accent. `trailing` = removable scope tags (album, burst, import). */
export function FilterChips<T extends string>({ chips, value, onChange, trailing }: { chips: readonly Chip<T>[]; value: T; onChange: (v: T) => void; trailing?: readonly { id: string; icon: SFSymbol; label: string; a11y: string; onPress: () => void }[] }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} keyboardShouldPersistTaps="handled">
      {chips.map((c) => (
        <ChipView
          key={c.value}
          chip={c}
          selected={c.value === value}
          onPress={() => {
            if (c.value !== value) void Haptics.selectionAsync();
            onChange(c.value);
          }}
        />
      ))}
      {trailing?.map((t) => (
        <PressableScale key={t.id} testID={`chip-clear-${t.id}`} accessibilityRole="button" accessibilityLabel={t.a11y} hitSlop={4} onPress={t.onPress} scale={0.94}>
          <View style={[styles.chip, styles.tag]}>
            <SymbolView name={t.icon} size={13} tintColor={color.text} />
            <Text style={styles.label}>{t.label}</Text>
            <SymbolView name="xmark" size={10} tintColor={color.textSecondary} weight="bold" />
          </View>
        </PressableScale>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: space.md, gap: space.xs, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: space.xs, height: 36, paddingHorizontal: space.sm + 2, borderRadius: radius.pill },
  tag: { backgroundColor: color.surfaceRaised },
  label: { ...type.callout, color: color.text },
  count: { ...type.value },
});
