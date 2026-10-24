import * as Haptics from 'expo-haptics';
import { useEffect, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { Icon } from '@/components/Icon';
import { color, radius, space, type } from '@/design/tokens';
import { TOOLS, type Tool } from '@/features/editor/tools';
import type { Recipe } from '@/features/editor/recipe';
import { toolTouched } from '@/features/editor/tools';
import de from '@/i18n/de';

export const TOOLBAR_H = 64;
const ITEM_W = 72;

/** Scrollable tool row in workflow order. The active pill glides between tools; a dot marks tools with edits. */
export function ToolBar({ tool, onSelect, recipe, width }: { tool: Tool; onSelect: (t: Tool) => void; recipe: Recipe; width: number }) {
  const scroll = useRef<ScrollViewInstance>(null);
  const x = useSharedValue(TOOLS.findIndex((t) => t.id === tool) * ITEM_W);
  const idx = TOOLS.findIndex((t) => t.id === tool);

  useEffect(() => {
    x.value = withSpring(idx * ITEM_W, { damping: 24, stiffness: 300 });
    scroll.current?.scrollTo({ x: Math.max(0, idx * ITEM_W - (width - ITEM_W) / 2), animated: true });
  }, [idx, width, x]);
  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} style={styles.scroll} accessibilityRole="tablist" testID="editor-toolbar">
      <View style={styles.row}>
        <Animated.View style={[styles.pill, pill]} />
        {TOOLS.map((t) => {
          const on = t.id === tool;
          const touched = toolTouched(t.id, recipe);
          return (
            <Pressable
              key={t.id}
              testID={`tool-${t.id}`}
              accessibilityRole="tab"
              accessibilityLabel={de.editor.tools[t.id]}
              accessibilityValue={touched ? { text: de.editor.edited } : undefined}
              accessibilityState={{ selected: on }}
              onPress={() => {
                if (!on) void Haptics.selectionAsync();
                onSelect(t.id);
              }}
              style={styles.item}
            >
              <View>
                <Icon name={t.icon} tint={on ? color.accent : color.textSecondary} />
                {touched && <View style={styles.dot} />}
              </View>
              <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[type.micro, styles.label, { color: on ? color.accent : color.textTertiary }]}>
                {de.editor.tools[t.id]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { height: TOOLBAR_H, flexGrow: 0 },
  row: { flexDirection: 'row', height: TOOLBAR_H, alignItems: 'center' },
  pill: { position: 'absolute', left: 0, top: space.xxs, bottom: space.xxs, width: ITEM_W, borderRadius: radius.md, backgroundColor: color.surfaceRaised },
  item: { width: ITEM_W, height: TOOLBAR_H, alignItems: 'center', justifyContent: 'center', gap: 2 },
  label: { textTransform: 'none', letterSpacing: 0 },
  dot: { position: 'absolute', top: -2, right: -4, width: 6, height: 6, borderRadius: radius.pill, backgroundColor: color.accent },
});
