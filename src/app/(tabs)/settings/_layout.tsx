import { Stack } from 'expo-router';
import { color } from '@/design/tokens';
import de from '@/i18n/de';

export default function SettingsLayout() {
  return (
    <Stack
      screenOptions={{
        headerTintColor: color.accent,
        headerTitleStyle: { color: color.text },
        headerStyle: { backgroundColor: color.bg },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'default',
        contentStyle: { backgroundColor: color.bg },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="camera" options={{ title: de.settings.rows.camera }} />
      <Stack.Screen name="library" options={{ title: de.settings.rows.library }} />
      <Stack.Screen name="export" options={{ title: de.settings.rows.export }} />
      <Stack.Screen name="immich" options={{ title: de.settings.immichPage }} />
      <Stack.Screen name="about" options={{ title: de.settings.rows.about }} />
    </Stack>
  );
}
