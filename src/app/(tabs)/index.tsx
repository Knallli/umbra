import { Button, Host, Menu } from '@expo/ui/swift-ui';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, SectionList, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionButton } from '@/components/ActionButton';
import { PhotoCell, GRID_COLUMNS, GRID_GAP } from '@/components/PhotoCell';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Segmented } from '@/components/Segmented';
import { formatDayHeading } from '@/design/format';
import { color, space, type } from '@/design/tokens';
import { applyPresetToMany, exportPhotos } from '@/features/export/export';
import {
  addToAlbum, createAlbum, deletePhoto, listAlbums, listPhotos, listPresets,
  type Album, type DaySection, type Filter, type LibraryItem, type Preset,
} from '@/features/library/repo';
import { useLibrary } from '@/features/library/store';
import { useSettings } from '@/features/settings/settings';
import de from '@/i18n/de';

const FILTERS = (['all', 'picks', 'rated', 'rejected'] as const).map((value) => ({ value, label: de.library.filters[value] }));

type RowSection = { day: string; count: number; data: LibraryItem[][] };

const toRows = (sections: DaySection[]): RowSection[] =>
  sections.map(({ day, data }) => ({
    day,
    count: data.length,
    data: Array.from({ length: Math.ceil(data.length / GRID_COLUMNS) }, (_, i) => data.slice(i * GRID_COLUMNS, (i + 1) * GRID_COLUMNS)),
  }));

const sheet = (title: string, labels: string[], destructiveIndex?: number) =>
  new Promise<number | null>((resolve) =>
    ActionSheetIOS.showActionSheetWithOptions(
      { title, options: [...labels, de.common.cancel], cancelButtonIndex: labels.length, destructiveButtonIndex: destructiveIndex, userInterfaceStyle: 'dark' },
      (i) => resolve(i === labels.length ? null : i),
    ),
  );

const promptText = (title: string, message: string, confirm: string, initial = '') =>
  new Promise<string | null>((resolve) =>
    Alert.prompt(title, message, [
      { text: de.common.cancel, style: 'cancel', onPress: () => resolve(null) },
      { text: confirm, onPress: (t?: string) => resolve(t?.trim() || null) },
    ], 'plain-text', initial, 'default', { userInterfaceStyle: 'dark' }),
  );

export default function LibraryScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const cell = Math.floor((width - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS);
  const version = useLibrary((s) => s.version);
  const [filter, setFilter] = useState<Filter>('all');
  const [album, setAlbum] = useState<Album | null>(null);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [sections, setSections] = useState<DaySection[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const albumId = album?.id;
  useEffect(() => {
    let alive = true;
    void Promise.all([listPhotos({ filter, albumId }), listAlbums()]).then(([s, a]) => {
      if (!alive) return;
      setSections(s);
      setAlbums(a);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [filter, albumId, version]);

  const rows = toRows(sections);
  const ids = [...selected];

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(de.common.error, String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const onPreset = async () => {
    const presets: Preset[] = await listPresets();
    if (!presets.length) return Alert.alert(de.library.applyPreset, de.library.noPresets);
    const i = await sheet(de.library.choosePreset, presets.map((p) => p.name));
    if (i === null) return;
    await run(async () => {
      const { failed } = await applyPresetToMany(ids, presets[i].id);
      if (failed.length) Alert.alert(de.common.error, de.library.presetFailed(failed.length));
      else stopSelecting();
    });
  };

  const onExport = () =>
    run(async () => {
      const { exportFormat, exportQuality } = useSettings.getState().settings;
      const { results, failed } = await exportPhotos(ids, { format: exportFormat, quality: exportQuality, includeRaw: false });
      void Haptics.notificationAsync(failed.length ? Haptics.NotificationFeedbackType.Error : Haptics.NotificationFeedbackType.Success);
      Alert.alert(de.library.export, [de.library.exported(results.length), failed.length ? de.library.exportFailed(failed.length) : ''].filter(Boolean).join(' '));
      if (!failed.length) stopSelecting();
    });

  const onAlbum = async () => {
    const i = await sheet(de.library.chooseAlbum, [...albums.map((a) => a.name), de.library.newAlbum]);
    if (i === null) return;
    await run(async () => {
      let id = albums[i]?.id;
      if (!id) {
        const name = await promptText(de.library.newAlbumTitle, de.library.newAlbumMessage, de.library.create);
        if (!name) return;
        id = await createAlbum(name);
      }
      await addToAlbum(id, ids);
      stopSelecting();
    });
  };

  const onDelete = () =>
    Alert.alert(de.library.deleteTitle(ids.length), de.library.deleteBody, [
      { text: de.common.cancel, style: 'cancel' },
      {
        text: de.common.delete,
        style: 'destructive',
        onPress: () =>
          void run(async () => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            for (const id of ids) await deletePhoto(id);
            stopSelecting();
          }),
      },
    ]);

  const newAlbum = async () => {
    const name = await promptText(de.library.newAlbumTitle, de.library.newAlbumMessage, de.library.create);
    if (name) setAlbum({ id: await createAlbum(name), name, createdAt: '', count: 0, coverThumb: null });
  };

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + space.xs }]}>
        <View style={styles.titleRow}>
          <Text style={styles.title} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit>
            {de.library.title}
          </Text>
          <PrimaryButton variant="ghost" label={selecting ? de.library.selectDone : de.library.select} onPress={selecting ? stopSelecting : () => setSelecting(true)} />
        </View>
        <View style={styles.filterRow}>
          <View style={{ flex: 1 }}>
            <Segmented options={FILTERS} value={filter} onChange={setFilter} label={de.library.title} />
          </View>
          <Host matchContents style={styles.menuHost}>
            <Menu label={album?.name ?? de.library.albumMenu} systemImage="rectangle.stack">
              <Button label={de.library.allPhotos} systemImage={album ? undefined : 'checkmark'} onPress={() => setAlbum(null)} />
              {albums.map((a) => (
                <Button key={a.id} label={`${a.name} (${a.count})`} systemImage={album?.id === a.id ? 'checkmark' : undefined} onPress={() => setAlbum(a)} />
              ))}
              <Button label={de.library.newAlbum} systemImage="plus" onPress={() => void newAlbum()} />
            </Menu>
          </Host>
        </View>
      </View>

      <SectionList
        sections={rows}
        keyExtractor={(row) => row[0].id}
        stickySectionHeadersEnabled={false}
        initialNumToRender={8}
        windowSize={7}
        removeClippedSubviews
        contentContainerStyle={{ paddingBottom: (selecting ? 96 : 0) + insets.bottom }}
        renderSectionHeader={({ section }) => (
          <View style={styles.dayHeader}>
            <Text style={styles.dayText} accessibilityRole="header">
              {formatDayHeading(section.day)}
            </Text>
            <Text style={styles.dayCount}>{section.count}</Text>
          </View>
        )}
        renderItem={({ item: row, section }) => (
          <View style={styles.row}>
            {row.map((p) => (
              <PhotoCell
                key={p.id}
                item={p}
                day={section.day}
                size={cell}
                selecting={selecting}
                selected={selected.has(p.id)}
                onPress={() => (selecting ? toggle(p.id) : router.push(`/photo/${p.id}`))}
                onLongPress={() => {
                  if (!selecting) {
                    void Haptics.selectionAsync();
                    setSelecting(true);
                    setSelected(new Set([p.id]));
                  }
                }}
              />
            ))}
          </View>
        )}
        ListEmptyComponent={
          loaded ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{filter === 'all' && !album ? de.library.emptyTitle : de.library.emptyFilter}</Text>
              {filter === 'all' && !album && (
                <>
                  <Text style={styles.emptyBody}>{de.library.emptyBody}</Text>
                  <PrimaryButton label={de.library.goImport} onPress={() => router.navigate('/import')} />
                </>
              )}
            </View>
          ) : undefined
        }
      />

      {selecting && (
        <View style={[styles.bar, { paddingBottom: insets.bottom + space.xs }]}>
          <Text style={styles.barCount} accessibilityLiveRegion="polite">
            {de.library.selectedCount(ids.length)}
          </Text>
          <View style={styles.barActions}>
            <ActionButton icon="wand.and.stars" label={de.library.applyPreset} onPress={() => void onPreset()} disabled={!ids.length || busy} />
            <ActionButton icon="square.and.arrow.up" label={de.library.export} onPress={() => void onExport()} disabled={!ids.length || busy} />
            <ActionButton icon="rectangle.stack.badge.plus" label={de.library.toAlbum} onPress={() => void onAlbum()} disabled={!ids.length || busy} />
            <ActionButton icon="trash" label={de.common.delete} onPress={onDelete} danger disabled={!ids.length || busy} />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  header: { paddingHorizontal: space.md, paddingBottom: space.xs, gap: space.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...type.largeTitle, color: color.text, flexShrink: 1 },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  menuHost: { minWidth: 44, minHeight: 44 },
  dayHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingHorizontal: space.md, paddingTop: space.md, paddingBottom: space.xs, backgroundColor: color.bg },
  dayText: { ...type.callout, color: color.text },
  dayCount: { ...type.value, color: color.textSecondary },
  row: { flexDirection: 'row', gap: GRID_GAP, marginBottom: GRID_GAP },
  empty: { alignItems: 'center', gap: space.md, padding: space.xl, paddingTop: space.xxl },
  emptyTitle: { ...type.title, color: color.text, textAlign: 'center' },
  emptyBody: { ...type.body, color: color.textSecondary, textAlign: 'center' },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: color.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, paddingTop: space.xs },
  barCount: { ...type.caption, color: color.textSecondary, textAlign: 'center' },
  barActions: { flexDirection: 'row', paddingHorizontal: space.xs },
});
