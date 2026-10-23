import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { color, radius, space, type } from '@/design/tokens';

type Variant = 'primary' | 'secondary' | 'ghost';

export function PrimaryButton({
  label, onPress, variant = 'primary', disabled, busy, danger, flex, testID,
}: {
  label: string; onPress?: () => void; variant?: Variant; disabled?: boolean; busy?: boolean; danger?: boolean; flex?: boolean; testID?: string;
}) {
  const off = disabled || busy;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        flex && { flex: 1 },
        variant === 'primary' && { backgroundColor: off ? color.surfaceRaised : pressed ? color.accentPressed : color.accent },
        variant === 'secondary' && { backgroundColor: pressed ? color.surface : color.surfaceRaised },
        variant === 'ghost' && { backgroundColor: pressed ? color.surface : 'transparent' },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={variant === 'primary' ? color.onAccent : color.text} />
      ) : (
        <Text
          maxFontSizeMultiplier={variant === 'ghost' ? 1.3 : undefined} // ghost = bar button; iOS caps those too
          style={[
            type.body,
            { fontWeight: '600' },
            variant === 'primary' && { color: off ? color.textTertiary : color.onAccent },
            variant === 'secondary' && { color: off ? color.textTertiary : danger ? color.danger : color.text },
            variant === 'ghost' && { color: off ? color.textTertiary : danger ? color.danger : color.textSecondary },
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 48, borderRadius: radius.pill, paddingHorizontal: space.lg, alignItems: 'center', justifyContent: 'center' },
});
