import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionButton } from '@/components/ActionButton';
import { ExifPanel } from '@/components/ExifPanel';
import { Icon, IconButton } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Rating } from '@/components/Rating';
import { RawBadge } from '@/components/RawBadge';
import { color, radius, space, type } from '@/design/tokens';
import { exportPhotos, sharePhoto } from '@/features/export/export';
import { addToAlbum, createAlbum, deletePhoto, getPair, listAlbums, setFlag, setRating } from '@/features/library/repo';
import { ensurePreview } from '@/features/immich/library';
import { useLibrary } from '@/features/library/store';
import { useSettings } from '@/features/settings/settings';
import de from '@/i18n/de';
import type { Photo } from '@/lib/db';

type Loaded = { cover: Photo; hasRaw: boolean } | 'missing' | null;

export default function PhotoScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const version = useLibrary((s) => s.version);
  const [data, setData] = useState<Loaded>(null);
  const [chrome, setChrome] = useState(true);
  const [info, setInfo] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void getPair(id).then((p) => alive && setData(p ? { cover: p.cover, hasRaw: !!p.raw } : 'missing'));
    return () => {
      alive = false;
    };
  }, [id, version]);

  useEffect(() => void ensurePreview(id).catch(() => undefined), [id]); // Immich-only photos arrive with a thumbnail-sized preview

  if (data === 'missing' || data === null) {
    return (
      <View style={[styles.screen, styles.center]}>
        <Text style={styles.body}>{data === null ? de.library.working : de.photo.notFound}</Text>
        <PrimaryButton variant="secondary" label={de.common.back} onPress={() => router.back()} />
      </View>
    );
  }
  const { cover: photo, hasRaw } = data;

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

  return (
    <View style={styles.screen}>
      <Pressable style={StyleSheet.absoluteFill} onPress={() => setChrome((c) => !c)} accessibilityLabel={de.photo.photo}>
        <Image
          source={{ uri: photo.previewUri }}
          recyclingKey={`${photo.id}-${photo.previewUri}`}
          cachePolicy="memory-disk"
          contentFit="contain"
          transition={0}
          style={StyleSheet.absoluteFill}
        />
      </Pressable>

      {chrome && (
        <>
          <View style={[styles.top, { paddingTop: insets.top }]} pointerEvents="box-none">
            <IconButton name="chevron.backward" label={de.common.back} tint={color.text} onPress={() => router.back()} />
            <View style={styles.topRight}>
              {hasRaw && <RawBadge />}
              <IconButton name="info.circle" label={de.photo.info} onPress={() => setInfo(true)} />
              <IconButton name="square.and.arrow.up" label={de.photo.share} onPress={() => void run(() => sharePhoto(photo.id))} />
            </View>
          </View>

          <View style={[styles.bottom, { paddingBottom: insets.bottom + space.sm }]}>
            {photo.localUri === null && (
              <View style={styles.immich}>
                <Icon name="icloud" size={14} tint={color.success} />
                <Text style={[type.caption, { color: color.success }]}>{de.photo.inImmich}</Text>
              </View>
            )}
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
                  name="xmark.circle"
                  tint={photo.flag === 'reject' ? color.danger : color.textSecondary}
                  label={photo.flag === 'reject' ? de.photo.unreject : de.photo.reject}
                  onPress={() => {
                    if (photo.flag !== 'reject') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                    toggleFlag('reject');
                  }}
                />
              </View>
            </View>
            <PrimaryButton label={de.photo.edit} onPress={() => router.push(`/edit/${photo.id}`)} />
            <View style={styles.actions}>
              <ActionButton icon="square.and.arrow.down" label={de.photo.export} onPress={() => void onExport()} disabled={busy} />
              <ActionButton icon="square.and.arrow.up" label={de.photo.share} onPress={() => void run(() => sharePhoto(photo.id))} disabled={busy} />
              <ActionButton icon="rectangle.stack.badge.plus" label={de.photo.toAlbum} onPress={() => void onAlbum()} disabled={busy} />
              <ActionButton icon="trash" label={de.photo.delete} onPress={onDelete} danger disabled={busy} />
            </View>
          </View>
        </>
      )}
      <ExifPanel photo={photo} open={info} onOpenChange={setInfo} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  center: { alignItems: 'center', justifyContent: 'center', gap: space.md },
  body: { ...type.body, color: color.textSecondary },
  top: { position: 'absolute', top: 0, left: space.xxs, right: space.xxs, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: color.overlay, paddingHorizontal: space.md, paddingTop: space.xs, gap: space.xs },
  immich: { flexDirection: 'row', alignItems: 'center', gap: space.xxs, alignSelf: 'flex-start', backgroundColor: color.surfaceRaised, borderRadius: radius.pill, paddingHorizontal: space.xs, paddingVertical: space.xxs },
  rateRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  actions: { flexDirection: 'row' },
});
