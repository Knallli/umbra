import { LabeledContent, Picker, Section, Slider, Text, Toggle } from '@expo/ui/swift-ui';
import { accessibilityLabel, accessibilityValue, listRowBackground, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import { useRef, useState } from 'react';
import { SettingsForm } from '@/components/SettingsForm';
import { formatNumber } from '@/design/format';
import { color } from '@/design/tokens';
import { useSettings } from '@/features/settings/settings';
import de from '@/i18n/de';

const row = [listRowBackground(color.surface)];
const formats = [{ value: 'jpeg', label: 'JPEG' }, { value: 'heif', label: 'HEIF' }] as const;

export default function ExportSettings() {
  const { settings, update } = useSettings();
  const [quality, setQuality] = useState(settings.exportQuality);
  const qualityRef = useRef(quality); // onEditingChanged fires before the state update is visible
  const pct = `${formatNumber(Math.round(quality * 100), 0)} %`;

  return (
    <SettingsForm>
      <Section title={de.settings.exportSection} footer={<Text>{de.settings.exportFooter}</Text>} modifiers={row}>
        <Picker label={de.settings.format} selection={settings.exportFormat} modifiers={[pickerStyle('segmented'), accessibilityLabel(de.settings.format)]} onSelectionChange={(v: 'jpeg' | 'heif') => void update({ exportFormat: v })}>
          {formats.map((f) => (
            <Text key={f.value} modifiers={[tag(f.value)]}>{f.label}</Text>
          ))}
        </Picker>
        <LabeledContent label={de.settings.quality}>
          <Text>{pct}</Text>
        </LabeledContent>
        <Slider
          value={quality}
          min={0.5}
          max={1}
          step={0.05}
          onValueChange={(v) => {
            qualityRef.current = v;
            setQuality(v);
          }}
          onEditingChanged={(editing) => !editing && void update({ exportQuality: qualityRef.current })}
          modifiers={[accessibilityLabel(de.settings.quality), accessibilityValue(pct)]}
        />
      </Section>
      <Section footer={<Text>{de.settings.exportHdrFooter}</Text>} modifiers={row}>
        <Toggle label={de.settings.exportHdr} isOn={settings.exportHdr} onIsOnChange={(v) => void update({ exportHdr: v })} />
      </Section>
    </SettingsForm>
  );
}
