import { Image } from 'expo-image';
import type { Scene } from 'image-engine';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { PressableScale } from '@/components/PressableScale';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Slider } from '@/components/Slider';
import { color, motion, radius, space, type } from '@/design/tokens';
import { RECOMMENDED_LOOKS } from '@/features/editor/looks';
import de from '@/i18n/de';
import type { LookItem } from './useLooks';

const CARD = 84;

/** Looks as live thumbnails of this photo; the applied look gets an intensity slider. */
export function LooksPanel({ items, thumbs, scene, selectedId, amount, onPick, onAmount, onAmountCommit, onSave }: {
  items: LookItem[];
  thumbs: Record<string, string>;
  /** Detected scene: its recommended looks (already sorted first) get a tag. */
  scene: Scene | null;
  /** The look currently producing the recipe, or null once the recipe was edited by hand. */
  selectedId: string | null;
  amount: number;
  onPick: (item: LookItem) => void;
  onAmount: (v: number) => void;
  onAmountCommit: () => void;
  onSave: (name: string) => void;
}) {
  const save = () =>
    Alert.prompt(de.editor.lookTitle, de.editor.lookMessage, [
      { text: de.common.cancel, style: 'cancel' },
      { text: de.common.save, onPress: (name?: string) => onSave(name?.trim() || de.editor.lookDefault) },
    ], 'plain-text', de.editor.lookDefault, 'default', { userInterfaceStyle: 'dark' });

  const selected = selectedId ?? 'none';
  const recommended = RECOMMENDED_LOOKS[scene ?? 'general'];
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip} style={styles.stripScroll}>
        {items.map((it) => {
          const on = it.id === selected;
          return (
            <PressableScale
              key={it.id}
              testID={`look-${it.id}`}
              accessibilityRole="button"
              accessibilityLabel={it.name}
              accessibilityState={{ selected: on }}
              onPress={() => onPick(it)}
              style={styles.item}
            >
              <View style={[styles.thumb, on && styles.thumbOn]}>
                {thumbs[it.id] && <Image source={{ uri: thumbs[it.id] }} cachePolicy="none" contentFit="cover" transition={motion.base} style={StyleSheet.absoluteFill} />}
              </View>
              <Text numberOfLines={1} style={[type.caption, { color: on ? color.accent : color.textSecondary }]}>{it.name}</Text>
              {recommended.includes(it.id) && <Text numberOfLines={1} style={[type.caption, styles.tag]}>{de.editor.recommended}</Text>}
            </PressableScale>
          );
        })}
      </ScrollView>
      {selectedId && selectedId !== 'none' && (
        <Slider
          testID="slider-look-amount"
          label={de.editor.sliders.amount}
          value={amount}
          min={0}
          max={100}
          step={1}
          unit=" %"
          onChange={onAmount}
          onCommit={onAmountCommit}
          onReset={() => {
            onAmount(100);
            onAmountCommit();
          }}
        />
      )}
      <PrimaryButton testID="look-save" variant="secondary" label={de.editor.saveLook} onPress={save} />
    </>
  );
}

const styles = StyleSheet.create({
  stripScroll: { marginHorizontal: -space.md, flexGrow: 0 },
  strip: { paddingHorizontal: space.md, gap: space.xs },
  item: { width: CARD, gap: space.xxs, alignItems: 'center' },
  thumb: { width: CARD, height: CARD, borderRadius: radius.md, overflow: 'hidden', backgroundColor: color.surfaceRaised, borderWidth: 2, borderColor: 'transparent' },
  tag: { color: color.accent, backgroundColor: color.surfaceRaised, borderRadius: radius.pill, paddingHorizontal: space.xs },
  thumbOn: { borderColor: color.accent },
});
