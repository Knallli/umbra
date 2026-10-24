import { StyleSheet, Text, View } from 'react-native';
import de from '@/i18n/de';
import { color, radius, space, type } from '@/design/tokens';

/** Small pill; RAW by default, also marks merge results (HDR / Stack). */
export function RawBadge({ label = de.photo.raw }: { label?: string }) {
  return (
    <View style={styles.badge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { backgroundColor: color.surfaceRaised, borderRadius: radius.pill, paddingHorizontal: space.xs, paddingVertical: 2 },
  text: { ...type.micro, color: color.textSecondary },
});
