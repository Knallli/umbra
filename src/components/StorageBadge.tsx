import { StyleSheet, Text, View } from 'react-native';
import { color, radius, space, type } from '@/design/tokens';
import { storageLabel, type Storage } from '@/features/library/storage';
import { Icon } from './Icon';

/** Icons for the places that hold the original; the label is the VoiceOver text, or visible with `showLabel`. */
export function StorageBadge({ storage, showLabel }: { storage: Storage; showLabel?: boolean }) {
  const label = storageLabel(storage);
  const size = showLabel ? 14 : 11;
  return (
    <View style={styles.badge} accessible accessibilityLabel={label}>
      {storage.camera && <Icon name="camera" size={size} tint={color.textSecondary} />}
      {storage.iphone && <Icon name="iphone" size={size} tint={color.textSecondary} />}
      {storage.cloud && <Icon name="icloud" size={size} tint={color.success} />}
      {showLabel && <Text style={styles.text}>{label}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: space.xxs, backgroundColor: color.surfaceRaised, borderRadius: radius.pill, paddingHorizontal: space.xs, paddingVertical: 2 },
  text: { ...type.caption, color: color.text },
});
