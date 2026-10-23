import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import de from '@/i18n/de';
import { formatDayHeading } from '@/design/format';
import { color, radius, space, type } from '@/design/tokens';
import type { LibraryItem } from '@/features/library/repo';
import { Icon } from './Icon';
import { RawBadge } from './RawBadge';

export const GRID_COLUMNS = 3;
export const GRID_GAP = 2;

function photoLabel(p: LibraryItem, day: string) {
  const flag = p.flag === 'pick' ? de.photo.flagPick : p.flag === 'reject' ? de.photo.flagReject : '';
  return [de.photo.photo, formatDayHeading(day), p.rating ? de.photo.stars(p.rating) : '', flag, p.hasRaw ? de.photo.raw : ''].filter(Boolean).join(', ');
}

export function PhotoCell({
  item, day, size, selecting, selected, onPress, onLongPress,
}: {
  item: LibraryItem; day: string; size: number; selecting: boolean; selected: boolean; onPress: () => void; onLongPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={photoLabel(item, day)}
      accessibilityState={selecting ? { selected } : undefined}
      style={{ width: size, height: size, backgroundColor: color.surface }}
    >
      <Image
        source={{ uri: item.thumbUri }}
        recyclingKey={item.id}
        cachePolicy="memory-disk"
        contentFit="cover"
        transition={0}
        style={StyleSheet.absoluteFill}
        accessible={false}
      />
      {item.flag === 'reject' && <View style={[StyleSheet.absoluteFill, { backgroundColor: color.overlay }]} />}
      <View style={styles.bottom} pointerEvents="none">
        {item.hasRaw ? <RawBadge /> : <View />}
        <View style={styles.marks}>
          {item.rating > 0 && <Text style={styles.rating} maxFontSizeMultiplier={1.3}>{`${item.rating}★`}</Text>}
          {item.flag === 'pick' && <Icon name="flag.fill" size={12} tint={color.accent} />}
          {item.flag === 'reject' && <Icon name="xmark" size={12} tint={color.danger} />}
        </View>
      </View>
      {selecting && (
        <View style={[styles.check, selected && { backgroundColor: color.accent, borderColor: color.accent }]} pointerEvents="none">
          {selected && <Icon name="checkmark" size={14} tint={color.onAccent} />}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bottom: { position: 'absolute', left: space.xxs, right: space.xxs, bottom: space.xxs, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  marks: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  rating: { ...type.value, color: color.text, textShadowColor: color.overlay, textShadowRadius: 3 },
  check: {
    position: 'absolute', top: space.xxs, right: space.xxs, width: 24, height: 24, borderRadius: radius.pill,
    borderWidth: 1.5, borderColor: color.text, backgroundColor: color.overlay, alignItems: 'center', justifyContent: 'center',
  },
});
