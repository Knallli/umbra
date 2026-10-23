import { StyleSheet, Text, View } from 'react-native';
import de from '@/i18n/de';
import { color, radius, space, type } from '@/design/tokens';

export function RawBadge() {
  return (
    <View style={styles.badge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={styles.text}>{de.photo.raw}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { backgroundColor: color.surfaceRaised, borderRadius: radius.pill, paddingHorizontal: space.xs, paddingVertical: 2 },
  text: { ...type.micro, color: color.textSecondary },
});
