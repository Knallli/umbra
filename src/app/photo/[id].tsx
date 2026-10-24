import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActionSheetIOS, Alert, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { FlatList } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ExifPanel } from '@/components/ExifPanel';
import { MergeSheet } from '@/components/MergeSheet';
import { GlassBar } from '@/components/GlassBar';
import { IconButton } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { QualityBadges } from '@/components/QualityBadges';
import { StorageBadge } from '@/components/StorageBadge';
import { Rating } from '@/components/Rating';
import { RawBadge } from '@/components/RawBadge';
import { ZoomableImage } from '@/components/ZoomableImage';
import { formatDateTime } from '@/design/format';
import { color, motion, radius, space, type } from '@/design/tokens';
import { exportPhotos, sharePhoto } from '@/features/export/export';
import { bracketNeighbours } from '@/features/merge/series';
import { addToAlbum, createAlbum, deletePhoto, getPair, listAlbums, setFlag, setRating } from '@/features/library/repo';
import { ensurePreview } from '@/features/immich/library';
import { storageOf } from '@/features/library/storage';
import { useLibrary } from '@/features/library/store';
import { useSettings } from '@/features/settings/settings';
import de from '@/i18n/de';
import type { Photo } from '@/lib/db';
import type { LibraryItem } from '@/features/library/repo';

type Page = { id: string; previewUri: string; width: number | null; height: number | null };
type Loaded = { cover: Photo; hasRaw: boolean } | 'missing' | null;

export default function PhotoScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const version = useLibrary((s) => s.version);
  const items = useLibrary((s) => s.items);
  const [currentId, setCurrentId] = useState(id);
  const [data, setData] = useState<Loaded>(null);
  const [chrome, setChrome] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [info, setInfo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [merging, setMerging] = useState(false);
  const chromeOpacity = useSharedValue(1);

  useEffect(() => {
    let alive = true;
    void getPair(currentId).then((p) => alive && setData(p ? { cover: p.cover, hasRaw: !!p.raw } : 'missing'));
    return () => {
      alive = false;
    };
  }, [currentId, version]);

  useEffect(() => void ensurePreview(currentId).catch(() => undefined), [currentId]); // Immich-only photos arrive with a thumbnail-sized preview

  useEffect(() => {
    chromeOpacity.value = withTiming(chrome ? 1 : 0, { duration: motion.base });
  }, [chrome, chromeOpacity]);
  const chromeStyle = useAnimatedStyle(() => ({ opacity: chromeOpacity.value }));

  // Pages: the grid order the viewer was opened from; a deep link without it shows just this photo.
  // Frozen at open: unpicking/rejecting/rating in a filtered view must not remove the current page. Per-item fields stay live via `liveById`.
  const [snapshot, setSnapshot] = useState<LibraryItem[] | null>(null);
  if (snapshot === null && items.some((p) => p.id === id)) setSnapshot(items);
  const liveById = useMemo(() => new Map(items.map((p) => [p.id, p])), [items]);
  const startIndex = snapshot ? snapshot.findIndex((p) => p.id === id) : -1;
  const pages: Page[] = snapshot ?? (data && data !== 'missing' ? [data.cover] : []);
  const index = Math.max(0, pages.findIndex((p) => p.id === currentId));

  const onViewable = useCallback(({ viewableItems }: { viewableItems: { item: Page; isViewable: boolean }[] }) => {
    const next = viewableItems.find((v) => v.isViewable)?.item;
    if (next) {
      setCurrentId((cur) => {
        if (cur !== next.id) {
          void Haptics.selectionAsync();
          setZoomed(false);
        }
        return next.id;
      });
    }
  }, []);

  if (data === 'missing' || data === null) {
    return (
      <View style={[styles.screen, styles.center]}>
        <Text style={styles.body}>{data === null ? de.library.working : de.photo.notFound}</Text>
        <PrimaryButton variant="secondary" label={de.common.back} onPress={() => router.back()} />
      </View>
    );
  }
  // `data` still belongs to the previous page until the new getPair resolves; never act on that photo.
  const photo: Photo = data.cover.id === currentId ? data.cover : (liveById.get(currentId) ?? pages[index] as LibraryItem ?? data.cover);
  const hasRaw = data.cover.id === currentId ? data.hasRaw : false;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(de.common.error, `${de.photo.actionFailed} ${e instanceof Error ? e.message : ''}`.trim());
    } finally {
      setBusy(false);
    }
  };

  const onExport = () =>
    run(async () => {
      const { exportFormat, exportQuality } = useSettings.getState().settings;
      const { failed } = await exportPhotos([photo.id], { format: exportFormat, quality: exportQuality, includeRaw: false });
      if (failed.length) throw new Error(failed[0].error);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(de.photo.export, de.photo.exported);
    });

  const onAlbum = async () => {
    const albums = await listAlbums();
    const labels = [...albums.map((a) => a.name), de.library.newAlbum];
    ActionSheetIOS.showActionSheetWithOptions(
      { title: de.library.chooseAlbum, options: [...labels, de.common.cancel], cancelButtonIndex: labels.length, userInterfaceStyle: 'dark' },
      (i) => {
        if (i === labels.length) return;
        if (albums[i]) return void run(() => addToAlbum(albums[i].id, [photo.id]));
        Alert.prompt(de.library.newAlbumTitle, de.library.newAlbumMessage, [
          { text: de.common.cancel, style: 'cancel' },
          { text: de.library.create, onPress: (t?: string) => t?.trim() && void run(async () => addToAlbum(await createAlbum(t.trim()), [photo.id])) },
        ], 'plain-text', '', 'default', { userInterfaceStyle: 'dark' });
      },
    );
  };

  const onDelete = () =>
    Alert.alert(de.photo.deleteTitle, de.photo.deleteBody, [
      { text: de.common.cancel, style: 'cancel' },
      {
        text: de.common.delete,
        style: 'destructive',
        onPress: () =>
          void run(async () => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            await deletePhoto(photo.id);
            router.back();
          }),
      },
    ]);

  const toggleFlag = (flag: 'pick' | 'reject') => {
    void Haptics.selectionAsync();
    void setFlag(photo.id, photo.flag === flag ? null : flag);
  };

  // exposure bracket around this photo, from stored metadata only (older rows have no bias and never match)
  const bracket = photo.mergeMode ? [] : bracketNeighbours(photo as LibraryItem, items);
  const mergeLabel = photo.mergeMode === 'hdr' ? de.photo.badgeHdr : de.photo.badgeStack;

  const pageLabel = `${de.photo.photo}${pages.length > 1 ? `, ${de.photo.counter(index + 1, pages.length)}` : ''}`;
  const toggleChrome = () => setChrome((c) => !c);

  return (
      <View style={styles.screen}>
        <Stack.Screen options={{ fullScreenGestureEnabled: false }} />
        <StatusBar hidden={!chrome} animated />
        <FlatList
          data={pages}
          keyExtractor={(p) => p.id}
          horizontal
          pagingEnabled
          scrollEnabled={!zoomed}
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={Math.max(0, startIndex)}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          windowSize={3}
          maxToRenderPerBatch={2}
          initialNumToRender={1}
          onViewableItemsChanged={onViewable}
          viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
          renderItem={({ item }) => {
            const uri = item.id === photo.id ? photo.previewUri : (liveById.get(item.id)?.previewUri ?? item.previewUri);
            return (
            <ZoomableImage
              uri={uri}
              recyclingKey={`${item.id}-${uri}`}
              width={width}
              height={height}
              aspect={item.width && item.height ? item.width / item.height : 1.5}
              active={item.id === currentId}
              isZoomed={zoomed}
              label={pageLabel}
              onZoomChange={item.id === currentId ? setZoomed : () => undefined}
              onTap={toggleChrome}
            />
            );
          }}
        />

        <Animated.View style={[styles.top, { paddingTop: insets.top }, chromeStyle]} pointerEvents={chrome ? 'box-none' : 'none'}>
          <GlassBar style={styles.circle}>
            <IconButton name="chevron.backward" label={de.common.back} tint={color.text} onPress={() => router.back()} />
          </GlassBar>
          {pages.length > 1 && (
            <GlassBar style={styles.counter}>
              <Text style={styles.counterText} accessibilityLabel={de.photo.counter(index + 1, pages.length)}>{de.photo.counter(index + 1, pages.length)}</Text>
              {hasRaw && <RawBadge />}
            </GlassBar>
          )}
          <GlassBar>
            <IconButton name="info.circle" label={de.photo.info} tint={color.text} onPress={() => setInfo(true)} />
            <IconButton name="square.and.arrow.up" label={de.photo.share} tint={color.text} onPress={() => void run(() => sharePhoto(photo.id))} />
          </GlassBar>
        </Animated.View>

        <Animated.View style={[styles.bottom, { paddingBottom: insets.bottom + space.xs }, chromeStyle]} pointerEvents={chrome ? 'box-none' : 'none'}>
          <QualityBadges culling={photo.culling} />
          {photo.mergeMode && (
            <View style={styles.storage} testID="photo-merged">
              <RawBadge label={mergeLabel} />
              <Text style={styles.storageNote}>{de.photo.mergedFrom(photo.mergedFrom?.length ?? 0)}</Text>
            </View>
          )}
          {bracket.length > 1 && (
            <PrimaryButton testID="photo-bracket-hint" variant="secondary" label={de.photo.bracketHint} onPress={() => setMerging(true)} />
          )}
          <View style={styles.storage}>
            <StorageBadge storage={storageOf(photo)} showLabel />
            {(photo.photosAssetId !== null || photo.cameraSeenAt !== null) && (
              <Text style={styles.storageNote}>
                {[photo.photosAssetId !== null && de.storage.inPhotos, photo.cameraSeenAt !== null && de.storage.lastSeen(formatDateTime(new Date(photo.cameraSeenAt).toISOString()))].filter(Boolean).join(' · ')}
              </Text>
            )}
          </View>
          <GlassBar style={styles.panel}>
            <View style={styles.rateRow}>
              <Rating value={photo.rating} onChange={(n) => void setRating(photo.id, n)} />
              <View style={{ flexDirection: 'row' }}>
                <IconButton
                  name={photo.flag === 'pick' ? 'flag.fill' : 'flag'}
                  tint={photo.flag === 'pick' ? color.accent : color.textSecondary}
                  label={photo.flag === 'pick' ? de.photo.unpick : de.photo.pick}
                  onPress={() => toggleFlag('pick')}
                />
                <IconButton
                  name={photo.flag === 'reject' ? 'xmark.circle.fill' : 'xmark.circle'}
                  tint={photo.flag === 'reject' ? color.danger : color.textSecondary}
                  label={photo.flag === 'reject' ? de.photo.unreject : de.photo.reject}
                  onPress={() => {
                    if (photo.flag !== 'reject') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                    toggleFlag('reject');
                  }}
                />
              </View>
            </View>
            <View style={styles.actions}>
              <View style={{ flex: 1 }}>
                <PrimaryButton testID="photo-edit" label={de.photo.edit} onPress={() => router.push(`/edit/${photo.id}`)} />
              </View>
              <IconButton name="square.and.arrow.down" label={de.photo.export} tint={color.text} disabled={busy} onPress={() => void onExport()} />
              <IconButton name="rectangle.stack.badge.plus" label={de.photo.toAlbum} tint={color.text} disabled={busy} onPress={() => void onAlbum()} />
              <IconButton name="trash" label={de.photo.delete} tint={color.danger} disabled={busy} onPress={onDelete} />
            </View>
          </GlassBar>
        </Animated.View>
        <ExifPanel photo={photo} open={info} onOpenChange={setInfo} />
        <MergeSheet visible={merging} ids={bracket.map((p) => p.id)} onClose={() => setMerging(false)} onDone={() => undefined} />
      </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  center: { alignItems: 'center', justifyContent: 'center', gap: space.md },
  body: { ...type.body, color: color.textSecondary },
  top: { position: 'absolute', top: 0, left: space.sm, right: space.sm, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  circle: { width: 44, height: 44, justifyContent: 'center' },
  counter: { gap: space.xs, paddingHorizontal: space.sm, height: 36 },
  counterText: { ...type.value, color: color.text },
  bottom: { position: 'absolute', left: space.sm, right: space.sm, bottom: 0, gap: space.xs },
  storage: { alignItems: 'center', gap: space.xxs, alignSelf: 'center' },
  storageNote: { ...type.caption, color: color.textSecondary },
  panel: { flexDirection: 'column', alignItems: 'stretch', borderRadius: radius.lg, paddingHorizontal: space.sm, paddingVertical: space.xs, gap: space.xxs },
  rateRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
});
