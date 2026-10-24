import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { color } from '@/design/tokens';
import { startAutoPull } from '@/features/camera/autopull';
import { syncImmichLibrary } from '@/features/immich/library';
import { startAutoUpload } from '@/features/immich/queue';
import { useSettings } from '@/features/settings/settings';
import { getDb } from '@/lib/db';

void SplashScreen.preventAutoHideAsync();

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: color.bg, card: color.bg, border: color.border, text: color.text, primary: color.accent },
};

export default function RootLayout() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let stopPull: (() => void) | undefined;
    (async () => {
      // independent: a failed DB open must not leave the UI on default settings
      const [db, settings] = await Promise.allSettled([getDb(), useSettings.getState().load()]);
      if (db.status === 'rejected') console.warn('db failed', db.reason);
      if (settings.status === 'fulfilled') {
        stop = startAutoUpload();
        stopPull = startAutoPull();
        void syncImmichLibrary().catch((e) => console.warn('Immich sync failed', e));
      }
    })()
      .catch((e) => console.warn('startup failed', e))
      .finally(() => {
        setReady(true);
        void SplashScreen.hideAsync();
      });
    return () => {
      stop?.();
      stopPull?.();
    };
  }, []);

  if (!ready) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: color.bg }}>
      <ThemeProvider value={theme}>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bg } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="photo/[id]" />
          <Stack.Screen name="camera/setup" options={{ presentation: 'modal' }} />
          <Stack.Screen name="camera/browse" />
          <Stack.Screen name="edit/[id]" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        </Stack>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
