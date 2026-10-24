import { SymbolView } from 'expo-symbols';
import type { SFSymbol } from 'sf-symbols-typescript';
import { Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { color } from '@/design/tokens';

export function Icon({ name, size = 22, tint = color.textSecondary }: { name: SFSymbol; size?: number; tint?: string }) {
  return <SymbolView name={name} size={size} tintColor={tint} weight="regular" />;
}

/** 44x44 hit target icon button. `label` is the German VoiceOver label. */
export function IconButton({
  name, label, onPress, tint, disabled, selected, style, onPressIn, onPressOut, testID,
}: {
  name: SFSymbol; label: string; onPress?: () => void; tint?: string; disabled?: boolean; selected?: boolean;
  style?: StyleProp<ViewStyle>; onPressIn?: () => void; onPressOut?: () => void; testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      hitSlop={0}
      style={[{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }, style]}
    >
      <Icon name={name} tint={disabled ? color.textTertiary : (tint ?? color.textSecondary)} />
    </Pressable>
  );
}
