import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import de from '@/i18n/de';
import { formatDayHeading } from '@/design/format';
import { color, radius, space, type } from '@/design/tokens';
import type { LibraryItem } from '@/features/library/repo';
import { storageLabel, storageNeedsBadge, storageOf } from '@/features/library/storage';
import { Icon } from './Icon';
import { RawBadge } from './RawBadge';
import { StorageBadge } from './StorageBadge';

export const GRID_COLUMNS = 3;
export const GRID_GAP = 2;

const mergeLabel = (mode: 'hdr' | 'focus') => (mode === 'hdr' ? de.photo.badgeHdr : de.photo.badgeStack);

function photoLabel(p: LibraryItem, day: string) {
  const flag = p.flag === 'pick' ? de.photo.flagPick : p.flag === 'reject' ? de.photo.flagReject : '';
  const storage = storageOf(p);
  return [de.photo.photo, formatDayHeading(day), p.rating ? de.photo.stars(p.rating) : '', flag, p.hasRaw ? de.photo.raw : '', p.mergeMode ? mergeLabel(p.mergeMode) : '', storageNeedsBadge(storage) ? storageLabel(storage) : ''].filter(Boolean).join(', ');
}

export function PhotoCell({
  item, day, size, selecting, selected, stack, bestMark, onPress, onLongPress,
}: {
  item: LibraryItem; day: string; size: number; selecting: boolean; selected: boolean;
  /** Burst size when this cell stands for a collapsed burst: tapping opens the burst (onPress) instead of the viewer. */
  stack?: number;
  /** Marks the best frame inside an opened burst. */
  bestMark?: boolean;
  onPress: () => void; onLongPress: () => void;
}) {
  return (
    // Link supplies the navigation and the native zoom transition into the viewer; while selecting it only toggles.
    <Link
      href={`/photo/${item.id}`}
      asChild
      onPress={(e) => {
        if (selecting || stack) e.preventDefault();
        onPress();
      }}
    >
      <Pressable
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel={[photoLabel(item, day), stack ? de.culling.stack(stack) : ''].filter(Boolean).join(', ')}
        accessibilityState={selecting ? { selected } : undefined}
        style={{ width: size, height: size, backgroundColor: color.surface }}
      >
        <Link.AppleZoom>
          <View style={StyleSheet.absoluteFill}>
            <Image
              source={{ uri: item.thumbUri }}
              recyclingKey={item.id}
              cachePolicy="memory-disk"
              contentFit="cover"
              transition={0}
              style={StyleSheet.absoluteFill}
              accessible={false}
            />
          </View>
        </Link.AppleZoom>
        {item.flag === 'reject' && <View style={[StyleSheet.absoluteFill, { backgroundColor: color.overlay }]} />}
        {stack ? (
          <View style={styles.stack} pointerEvents="none" testID={`stack-${item.id}`}>
            <Icon name="square.stack.fill" size={12} tint={color.text} />
            <Text style={styles.stackText}>{stack}</Text>
          </View>
        ) : null}
        {storageNeedsBadge(storageOf(item)) && (
        <View style={styles.storage} pointerEvents="none">
          <StorageBadge storage={storageOf(item)} />
        </View>
      )}
      <View style={styles.bottom} pointerEvents="none">
          {item.hasRaw ? <RawBadge /> : item.mergeMode ? <RawBadge label={mergeLabel(item.mergeMode)} /> : <View />}
          <View style={styles.marks}>
            {item.rating > 0 && <Text style={styles.rating} maxFontSizeMultiplier={1.3}>{`${item.rating}★`}</Text>}
            {bestMark && item.culling?.burstBest && <Icon name="star.fill" size={12} tint={color.accent} />}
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
    </Link>
  );
}

const styles = StyleSheet.create({
  bottom: { position: 'absolute', left: space.xxs, right: space.xxs, bottom: space.xxs, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  storage: { position: 'absolute', top: space.xxs, left: space.xxs },
  marks: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  rating: { ...type.value, color: color.text, textShadowColor: color.overlay, textShadowRadius: 3 },
  stack: { position: 'absolute', top: space.xxs, left: space.xxs, flexDirection: 'row', alignItems: 'center', gap: space.xxs, backgroundColor: color.overlay, borderRadius: radius.pill, paddingHorizontal: space.xs, paddingVertical: 2 },
  stackText: { ...type.value, color: color.text },
  check: {
    position: 'absolute', top: space.xxs, right: space.xxs, width: 24, height: 24, borderRadius: radius.pill,
    borderWidth: 1.5, borderColor: color.text, backgroundColor: color.overlay, alignItems: 'center', justifyContent: 'center',
  },
});
