import { Pressable, Text } from 'react-native';
import type { SFSymbol } from 'sf-symbols-typescript';
import { color, space, type } from '@/design/tokens';
import { Icon } from './Icon';

/** Icon over caption, min 44pt tall; used in the grid action bar and photo actions. */
export function ActionButton({ icon, label, onPress, danger, disabled }: { icon: SFSymbol; label: string; onPress: () => void; danger?: boolean; disabled?: boolean }) {
  const tint = disabled ? color.textTertiary : danger ? color.danger : color.textSecondary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: space.xxs, opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name={icon} tint={tint} />
      <Text style={[type.caption, { color: tint }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
        {label}
      </Text>
    </Pressable>
  );
}
