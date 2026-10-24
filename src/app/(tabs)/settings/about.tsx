import { LabeledContent, Section, Text } from '@expo/ui/swift-ui';
import { listRowBackground } from '@expo/ui/swift-ui/modifiers';
import Constants from 'expo-constants';
import { SettingsForm } from '@/components/SettingsForm';
import { color } from '@/design/tokens';
import de from '@/i18n/de';

const row = [listRowBackground(color.surface)];

export default function AboutSettings() {
  return (
    <SettingsForm>
      <Section footer={<Text>{`${de.settings.aboutLead} ${de.settings.aboutPrivacyBody}`}</Text>} modifiers={row}>
        <LabeledContent label={de.settings.version}>
          <Text>{Constants.expoConfig?.version ?? ''}</Text>
        </LabeledContent>
        <LabeledContent label={de.settings.build}>
          <Text>{Constants.expoConfig?.ios?.buildNumber ?? '1'}</Text>
        </LabeledContent>
      </Section>
    </SettingsForm>
  );
}
