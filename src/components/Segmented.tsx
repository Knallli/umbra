import { Host, Picker, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';

/** Native SwiftUI segmented picker. */
export function Segmented<T extends string>({
  options, value, onChange, label,
}: {
  options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string;
}) {
  return (
    <Host style={{ height: 44 }} colorScheme="dark">
      <Picker<T>
        selection={value}
        onSelectionChange={onChange}
        modifiers={[pickerStyle('segmented'), accessibilityLabel(label)]}
      >
        {options.map((o) => (
          <Text key={o.value} modifiers={[tag(o.value)]}>
            {o.label}
          </Text>
        ))}
      </Picker>
    </Host>
  );
}
