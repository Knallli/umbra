import { useFocusEffect, router, type Href } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SFSymbol } from 'sf-symbols-typescript';
import { PressableScale } from '@/components/PressableScale';
import { formatNumber } from '@/design/format';
import { color, radius, space, tile, type } from '@/design/tokens';
import { isCameraSetUp } from '@/features/camera/errors';
import { createClient, normalizeBaseUrl } from '@/features/immich/client';
import { getApiKey, useSettings } from '@/features/settings/settings';
import de from '@/i18n/de';

type Reach = 'unknown' | 'ok' | 'down';

type RowProps = { icon: SFSymbol; tint: string; title: string; summary: string; href: Href; testID: string; ok?: boolean };

function Row({ icon, tint, title, summary, href, testID, ok }: RowProps) {
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${summary}`}
      scale={0.985}
      onPress={() => router.push(href)}
      style={styles.row}
    >
      <View style={[styles.tile, { backgroundColor: tint }]}>
        <SymbolView name={icon} size={17} tintColor="#FFFFFF" weight="medium" />
      </View>
      <Text style={styles.rowTitle} numberOfLines={1}>{title}</Text>
      <Text style={[styles.rowSummary, ok === false && { color: color.danger }]} numberOfLines={1}>{summary}</Text>
      <SymbolView name="chevron.right" size={12} tintColor={color.textTertiary} weight="semibold" />
    </PressableScale>
  );
}

const Group = ({ children }: { children: React.ReactNode }) => <View style={styles.group}>{children}</View>;
const Divider = () => <View style={styles.divider} />;

export default function SettingsOverview() {
  const insets = useSafeAreaInsets();
  const { camera, immich, saveToPhotos, photosAlbumName, exportFormat, exportQuality } = useSettings((s) => s.settings);
  const [reach, setReach] = useState<Reach>('unknown');
  const hasUrl = !!normalizeBaseUrl(immich.url);

  // Status line for Immich: a cheap unauthenticated ping each time the overview shows.
  useFocusEffect(
    useCallback(() => {
      setReach('unknown');
      if (!hasUrl || immich.mode === 'off') return;
      let alive = true;
      const timer = setTimeout(() => alive && setReach('down'), 5000);
      void (async () => {
        try {
          await createClient(immich.url, (await getApiKey()) ?? '').ping();
          if (alive) setReach('ok');
        } catch {
          if (alive) setReach('down');
        } finally {
          clearTimeout(timer);
        }
      })();
      return () => {
        alive = false;
        clearTimeout(timer);
      };
    }, [hasUrl, immich.url, immich.mode]),
  );

  const setUp = isCameraSetUp(camera);
  const immichSummary = !hasUrl
    ? de.settings.immichNoServer
    : immich.mode === 'off'
      ? de.settings.immichOff
      : [reach === 'ok' ? de.settings.immichConnected : reach === 'down' ? de.settings.immichUnreachable : '', de.settings.modes[immich.mode]].filter(Boolean).join(' · ');

  return (
    <ScrollView style={styles.screen} contentInsetAdjustmentBehavior="never" contentContainerStyle={[styles.content, { paddingTop: insets.top + space.xs }]}>
      <Text style={styles.title} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit>
        {de.settings.title}
      </Text>
      <Group>
        <Row testID="settings-camera" icon="camera.fill" tint={tile.camera} title={de.settings.rows.camera} summary={setUp ? camera.model || de.camera.modes[camera.mode] : de.camera.notSetUp} href="/settings/camera" />
        <Divider />
        <Row testID="settings-library" icon="externaldrive.fill" tint={tile.library} title={de.settings.rows.library} summary={saveToPhotos ? de.settings.librarySummaryPhotos(photosAlbumName) : de.settings.librarySummaryOff} href="/settings/library" />
        <Divider />
        <Row testID="settings-export" icon="square.and.arrow.up.fill" tint={tile.export} title={de.settings.rows.export} summary={`${exportFormat === 'heif' ? 'HEIF' : 'JPEG'} · ${formatNumber(Math.round(exportQuality * 100), 0)} %`} href="/settings/export" />
      </Group>
      <Group>
        <Row testID="settings-immich" icon="icloud.fill" tint={tile.immich} title={de.settings.rows.immich} summary={immichSummary} ok={reach !== 'down'} href="/settings/immich" />
      </Group>
      <Group>
        <Row testID="settings-about" icon="info.circle.fill" tint={tile.about} title={de.settings.rows.about} summary="" href="/settings/about" />
      </Group>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  title: { ...type.largeTitle, color: color.text },
  content: { padding: space.md, gap: space.lg },
  group: { backgroundColor: color.surface, borderRadius: radius.md, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 56, paddingHorizontal: space.md, paddingVertical: space.xs },
  tile: { width: 30, height: 30, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { ...type.body, color: color.text, flexShrink: 0 },
  rowSummary: { ...type.body, color: color.textSecondary, flex: 1, textAlign: 'right' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: color.border, marginLeft: space.md + 30 + space.sm },
});
