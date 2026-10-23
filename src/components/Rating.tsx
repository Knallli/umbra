import * as Haptics from 'expo-haptics';
import { View } from 'react-native';
import de from '@/i18n/de';
import { color } from '@/design/tokens';
import { IconButton } from './Icon';

/** Five stars; tapping the current rating clears it. */
export function Rating({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <View style={{ flexDirection: 'row' }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <IconButton
          key={n}
          name={n <= value ? 'star.fill' : 'star'}
          tint={n <= value ? color.text : color.textSecondary}
          label={de.photo.setRating(n)}
          selected={n === value}
          onPress={() => {
            void Haptics.selectionAsync();
            onChange(n === value ? 0 : n);
          }}
        />
      ))}
    </View>
  );
}
