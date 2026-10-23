import { NativeTabs } from 'expo-router/native-tabs';
import de from '@/i18n/de';
import { color } from '@/design/tokens';

export default function TabsLayout() {
  return (
    <NativeTabs tintColor={color.accent} backgroundColor={color.bg}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Icon sf={{ default: 'photo.on.rectangle', selected: 'photo.fill.on.rectangle.fill' }} />
        <NativeTabs.Trigger.Label>{de.tabs.library}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="import">
        <NativeTabs.Trigger.Icon sf="square.and.arrow.down" />
        <NativeTabs.Trigger.Label>{de.tabs.import}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Icon sf="gearshape" />
        <NativeTabs.Trigger.Label>{de.tabs.settings}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
