import { Button, Host, Menu, Picker, Section, Text as SText } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, labelStyle, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, SectionList, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionButton } from '@/components/ActionButton';
import { AutoPullPill } from '@/components/AutoPullPill';
import { FilterChips } from '@/components/FilterChips';
import { GlassBar } from '@/components/GlassBar';
import { Icon } from '@/components/Icon';
import { PressableScale } from '@/components/PressableScale';
import { PhotoCell, GRID_COLUMNS, GRID_GAP } from '@/components/PhotoCell';
import { MergeSheet } from '@/components/MergeSheet';
import { PasteEditSheet } from '@/components/PasteEditSheet';
import { PrimaryButton } from '@/components/PrimaryButton';
import { formatDayHeading, formatNumber } from '@/design/format';
import { color, motion, space, type } from '@/design/tokens';
import { kickAnalysis, useCulling } from '@/features/culling/queue';
import { useEditClipboard } from '@/features/editor/clipboard';
import { applyPresetToMany, exportPhotos } from '@/features/export/export';
import {
  addToAlbum, createAlbum, deletePhoto, filterCounts, listAlbums, listPhotos, listPresets,
  type Album, type DaySection, type Filter, type LibraryItem, type Preset, type TypeFilter,
} from '@/features/library/repo';
import { useLibrary } from '@/features/library/store';
import { useSettings } from '@/features/settings/settings';
import de from '@/i18n/de';

const FILTERS = ['all', 'picks', 'rated', 'rejected', 'best', 'blurry', 'eyes', 'bursts'] as const;
const TYPES = ['all', 'raw', 'jpeg'] as const;
const NO_COUNTS: Record<Filter, number> = { all: 0, picks: 0, rated: 0, rejected: 0, best: 0, blurry: 0, eyes: 0, bursts: 0 };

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
  const [fileType, setFileType] = useState<TypeFilter>('all');
  const [counts, setCounts] = useState(NO_COUNTS);
  const [album, setAlbum] = useState<Album | null>(null);
  const [burst, setBurst] = useState<{ id: string; size: number } | null>(null); // opened burst: shows all its members
  const [sessionId, setSessionId] = useState<string | null>(null); // from the import summary: that import only
  const params = useLocalSearchParams<{ filter?: string; session?: string; t?: string }>();
  const analysis = useCulling();
  const [albums, setAlbums] = useState<Album[]>([]);
  const [sections, setSections] = useState<DaySection[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [merging, setMerging] = useState(false);
  const hasClip = useEditClipboard((s) => !!s.clip);

  useEffect(() => void kickAnalysis(), []); // backfill photos that were never analysed

  // the import summary opens the library with a suggestion filter for its session (applied once per navigation)
  const paramKey = params.filter ? `${params.filter}|${params.session}|${params.t}` : null;
  const [appliedKey, setAppliedKey] = useState<string | null>(null);
  if (paramKey && paramKey !== appliedKey) {
    setAppliedKey(paramKey);
    if ((FILTERS as readonly string[]).includes(params.filter!)) {
      setFilter(params.filter as Filter);
      setSessionId(params.session ?? null);
      setAlbum(null);
      setFileType('all');
      setBurst(null);
    }
  }

  const albumId = album?.id;
  const burstId = burst?.id;
  useEffect(() => {
    let alive = true;
    const scope = { albumId, type: fileType, sessionId: sessionId ?? undefined };
    void Promise.all([listPhotos({ ...scope, filter, burstId }), listAlbums(), filterCounts(scope)]).then(([s, a, c]) => {
      if (!alive) return;
      setSections(s);
      setAlbums(a);
      setCounts(c);
      useLibrary.setState({ items: s.flatMap((d) => d.data) });
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [filter, albumId, fileType, sessionId, burstId, version]);

  const rows = toRows(sections);
  const isUnfiltered = filter === 'all' && !album && fileType === 'all' && !sessionId && !burst;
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
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.title} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit>
              {de.library.title}
            </Text>
            <View style={styles.subtitleRow}>
              <Text style={styles.subtitle} accessibilityLiveRegion="polite">
                {!loaded ? ' ' : burst ? de.library.photoCount(burst.size) : filter === 'bursts' ? de.culling.bursts(counts.bursts) : de.library.photoCount(counts[filter])}
              </Text>
              {analysis.running && analysis.total > 0 && (
                <Animated.Text
                  testID="analysis-status"
                  entering={FadeIn.duration(motion.base)}
                  exiting={FadeOut.duration(motion.base)}
                  style={styles.analysis}
                  accessibilityLabel={de.library.analysisA11y(analysis.done, analysis.total)}
                >
                  {de.library.analysis(analysis.done, analysis.total)}
                </Animated.Text>
              )}
            </View>
          </View>
          <View style={styles.titleActions}>
            <GlassBar style={styles.glassButton}>
              <Host matchContents style={styles.menuHost}>
                <Menu
                  label={de.library.filterMenu}
                  systemImage={album || fileType !== 'all' ? 'line.3.horizontal.decrease.circle.fill' : 'line.3.horizontal.decrease.circle'}
                  modifiers={[labelStyle('iconOnly'), buttonStyle('plain'), accessibilityLabel(de.library.filterMenu)]}
                >
                  <Section title={de.library.albumMenu}>
                    <Picker selection={album?.id ?? ''} onSelectionChange={(id: string) => setAlbum(albums.find((a) => a.id === id) ?? null)} modifiers={[pickerStyle('inline'), accessibilityLabel(de.library.albumMenu)]}>
                      <SText modifiers={[tag('')]}>{de.library.allPhotos}</SText>
                      {albums.map((a) => (
                        <SText key={a.id} modifiers={[tag(a.id)]}>{`${a.name} (${a.count})`}</SText>
                      ))}
                    </Picker>
                    <Button label={de.library.newAlbum} systemImage="plus" onPress={() => void newAlbum()} />
                  </Section>
                  <Section title={de.library.typeMenu}>
                    <Picker selection={fileType} onSelectionChange={(t: TypeFilter) => setFileType(t)} modifiers={[pickerStyle('inline'), accessibilityLabel(de.library.typeMenu)]}>
                      {TYPES.map((t) => (
                        <SText key={t} modifiers={[tag(t)]}>{de.library.types[t]}</SText>
                      ))}
                    </Picker>
                  </Section>
                </Menu>
              </Host>
            </GlassBar>
            <PressableScale testID="library-select" accessibilityRole="button" accessibilityLabel={selecting ? de.library.selectDone : de.library.select} onPress={selecting ? stopSelecting : () => setSelecting(true)} scale={0.94}>
              <GlassBar style={[styles.glassButton, { paddingHorizontal: space.md }]}>
                <Text style={styles.selectLabel}>{selecting ? de.library.selectDone : de.library.select}</Text>
              </GlassBar>
            </PressableScale>
          </View>
        </View>
        <FilterChips
          value={filter}
          onChange={(f) => {
            setFilter(f);
            setBurst(null);
          }}
          chips={FILTERS.map((value) => ({
            value,
            label: de.library.filters[value],
            count: loaded && value !== 'all' ? counts[value] : undefined, // 'Alle' is the subtitle
            a11y: `${de.library.filters[value]}, ${de.library.photoCount(counts[value])}`,
          }))}
          trailing={[
            ...(album ? [{ id: 'album', icon: 'rectangle.stack' as const, label: album.name, a11y: `${de.library.clearAlbum}: ${album.name}`, onPress: () => setAlbum(null) }] : []),
            ...(sessionId ? [{ id: 'session', icon: 'square.and.arrow.down' as const, label: de.library.sessionTag, a11y: de.library.clearSession, onPress: () => setSessionId(null) }] : []),
            ...(burst ? [{ id: 'burst', icon: 'square.stack' as const, label: de.library.burstTag(burst.size), a11y: de.library.clearBurst, onPress: () => setBurst(null) }] : []),
          ]}
        />
        <AutoPullPill />
      </View>

      <SectionList
        sections={rows}
        keyExtractor={(row) => row[0].id}
        stickySectionHeadersEnabled
        initialNumToRender={8}
        windowSize={7}
        contentContainerStyle={{ paddingBottom: (selecting ? 96 : 0) + insets.bottom }}
        renderSectionHeader={({ section }) => (
          <View style={styles.dayHeader}>
            <Text style={styles.dayText} accessibilityRole="header">
              {formatDayHeading(section.day)}
            </Text>
            <Text style={styles.dayCount}>{formatNumber(section.count, 0)}</Text>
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
                stack={filter === 'bursts' && !burst && !selecting && p.burstSize > 1 ? p.burstSize : undefined}
                bestMark={!!burst}
                onPress={() => {
                  if (selecting) toggle(p.id);
                  else if (filter === 'bursts' && !burst && p.culling?.burstId && p.burstSize > 1) {
                    void Haptics.selectionAsync();
                    setBurst({ id: p.culling.burstId, size: p.burstSize });
                  }
                }}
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
              <Icon name={isUnfiltered ? 'photo.on.rectangle.angled' : 'line.3.horizontal.decrease.circle'} size={44} tint={color.textTertiary} />
              <Text style={styles.emptyTitle}>{isUnfiltered ? de.library.emptyTitle : de.library.emptyFilter}</Text>
              {isUnfiltered ? (
                <>
                  <Text style={styles.emptyBody}>{de.library.emptyBody}</Text>
                  <PrimaryButton label={de.library.goImport} onPress={() => router.navigate('/import')} />
                </>
              ) : (
                <>
                  <Text style={styles.emptyBody}>{de.library.emptyFilterHint}</Text>
                  <PrimaryButton variant="secondary" label={de.library.showAll} onPress={() => { setFilter('all'); setAlbum(null); setFileType('all'); setSessionId(null); setBurst(null); }} />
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
            <ActionButton icon="doc.on.clipboard" label={de.library.pasteEdit} onPress={() => setPasting(true)} disabled={!ids.length || busy || !hasClip} />
            <ActionButton icon="square.stack.3d.down.forward" label={de.merge.action} onPress={() => setMerging(true)} disabled={ids.length < 2 || busy} />
            <ActionButton icon="square.and.arrow.up" label={de.library.export} onPress={() => void onExport()} disabled={!ids.length || busy} />
            <ActionButton icon="rectangle.stack.badge.plus" label={de.library.toAlbum} onPress={() => void onAlbum()} disabled={!ids.length || busy} />
            <ActionButton icon="trash" label={de.common.delete} onPress={onDelete} danger disabled={!ids.length || busy} />
          </View>
        </View>
      )}
      <PasteEditSheet visible={pasting} ids={ids} onClose={() => setPasting(false)} onDone={stopSelecting} />
      <MergeSheet visible={merging} ids={ids} onClose={() => setMerging(false)} onDone={stopSelecting} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  header: { paddingBottom: space.xs, gap: space.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md, gap: space.sm },
  title: { ...type.largeTitle, color: color.text },
  subtitleRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.xs },
  subtitle: { ...type.value, color: color.textSecondary },
  analysis: { ...type.value, color: color.accent },
  titleActions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  glassButton: { height: 44, minWidth: 44, justifyContent: 'center' },
  selectLabel: { ...type.callout, color: color.text },
  menuHost: { width: 44, height: 44 },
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
