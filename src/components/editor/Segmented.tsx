import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { color, radius, type } from '@/design/tokens';

/** Pill segmented control; the selected pill glides to its segment. Accent text marks the active mode. */
export function Segmented<T extends string>({ options, value, onChange, testID }: {
  options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; testID?: string;
}) {
  const [w, setW] = useState(0);
  const idx = Math.max(0, options.findIndex((o) => o.id === value));
  const seg = w > 0 ? (w - 4) / options.length : 0;
  const x = useSharedValue(0);
  useEffect(() => {
    x.value = withSpring(idx * seg, { damping: 26, stiffness: 320 });
  }, [idx, seg, x]);
  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <View testID={testID} style={styles.root} onLayout={(e) => setW(e.nativeEvent.layout.width)} accessibilityRole="tablist">
      {seg > 0 && <Animated.View style={[styles.pill, { width: seg }, pill]} />}
      {options.map((o) => (
        <Pressable
          key={o.id}
          testID={testID && `${testID}-${o.id}`}
          accessibilityRole="tab"
          accessibilityLabel={o.label}
          accessibilityState={{ selected: o.id === value }}
          onPress={() => {
            if (o.id !== value) void Haptics.selectionAsync();
            onChange(o.id);
          }}
          style={styles.seg}
        >
          <Text style={[type.callout, { color: o.id === value ? color.accent : color.textSecondary }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexDirection: 'row', padding: 2, borderRadius: radius.pill, backgroundColor: color.bg, minHeight: 44 },
  pill: { position: 'absolute', top: 2, bottom: 2, left: 2, borderRadius: radius.pill, backgroundColor: color.surfaceRaised },
  seg: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
});
