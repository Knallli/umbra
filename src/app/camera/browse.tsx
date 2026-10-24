import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassBar } from '@/components/GlassBar';
import { Icon, IconButton } from '@/components/Icon';
import { GRID_COLUMNS, GRID_GAP } from '@/components/PhotoCell';
import { PrimaryButton } from '@/components/PrimaryButton';
import { RawBadge } from '@/components/RawBadge';
import { color, radius, space, type } from '@/design/tokens';
import { stopAutoPull } from '@/features/camera/autopull';
import { listCatalog } from '@/features/camera/catalog';
import type { CameraContent } from '@/features/camera/contents';
import { cameraErrorHint, cameraErrorMessage } from '@/features/camera/errors';
import { importFromCamera } from '@/features/camera/import';
import { closeCamera, connectCamera, connectedMode, thumbnail, withKeepAwake } from '@/features/camera/session';
import { isKnown, type Known } from '@/features/import/plan';
import { originalKeys } from '@/features/library/repo';
import de from '@/i18n/de';

const isKnownContent = (c: CameraContent, keys: Known) => c.files.some((f) => isKnown(keys, { ...f, mtime: f.modified }));

// One PTP session handles one transaction at a time: thumbnails load strictly in sequence.
let thumbChain: Promise<unknown> = Promise.resolve();
const queueThumb = <T,>(fn: () => Promise<T>): Promise<T> => (thumbChain = thumbChain.then(fn, fn)) as Promise<T>;

const Cell = memo(function Cell({ content, size, isNew, selected, paused, onPress }: { content: CameraContent; size: number; isNew: boolean; selected: boolean; paused: boolean; onPress: (id: number) => void }) {
  const [uri, setUri] = useState<string | null>(null);
  const file = content.files.find((f) => f.kind !== 'raw') ?? content.files[0];
  const hasRaw = content.files.some((f) => f.kind === 'raw');
  useEffect(() => {
    if (uri || paused) return;
    let live = true;
    queueThumb(() => (live ? thumbnail(content, file) : Promise.resolve(null)))
      .then((u) => live && u && setUri(u))
      .catch(() => undefined); // placeholder stays; busy cards recover on the next visible render
    return () => {
      live = false;
    };
  }, [content, file, uri, paused]);
  return (
    <Pressable
      testID={`browse-cell-${content.contentId}`}
      onPress={() => onPress(content.contentId)}
      accessibilityRole="button"
      accessibilityLabel={[file.name, isNew ? de.camera.newMark : '', hasRaw ? de.photo.raw : ''].filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      style={{ width: size, height: size, backgroundColor: color.surface }}
    >
      {uri && <Image source={{ uri }} contentFit="cover" transition={0} style={StyleSheet.absoluteFill} accessible={false} />}
      <View style={styles.bottom} pointerEvents="none">
        {hasRaw ? <RawBadge /> : <View />}
        {isNew && <Text style={styles.newMark}>{de.camera.newMark}</Text>}
      </View>
      <View style={[styles.check, selected && { backgroundColor: color.accent, borderColor: color.accent }]} pointerEvents="none">
        {selected && <Icon name="checkmark" size={14} tint={color.onAccent} />}
      </View>
    </Pressable>
  );
});

export default function CameraBrowse() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const size = Math.floor((width - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [errorHint, setErrorHint] = useState<string | null>(null);
  const [via, setVia] = useState<'home' | 'camera'>('home');
  const [contents, setContents] = useState<CameraContent[]>([]);
  const [keys, setKeys] = useState<Known>(new Map());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number; name: string } | null>(null);
  const [notice, setNotice] = useState('');
  const abort = useRef<AbortController | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        await stopAutoPull(); // an automatic pass would cut the download
        await connectCamera();
        const [list, known] = await Promise.all([listCatalog(), originalKeys()]);
        if (!live) return;
        setVia(connectedMode() === 'smartphone' ? 'camera' : 'home');
        setContents(list.sort((a, b) => b.createdUtc - a.createdUtc));
        setKeys(known);
        setPhase('ready');
      } catch (e) {
        if (!live) return;
        setError(cameraErrorMessage(e));
        setErrorHint(cameraErrorHint(e));
        setPhase('error');
      }
    })();
    return () => {
      live = false;
      abort.current?.abort();
      void closeCamera().catch(() => undefined);
    };
  }, [attempt]);

  const newIds = useMemo(() => contents.filter((c) => !isKnownContent(c, keys)).map((c) => c.contentId), [contents, keys]);
  const toggle = useRef((id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    })).current;

  const importSelection = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setNotice('');
    setProgress({ done: 0, total: 0, name: '' });
    try {
      const picked = contents.filter((c) => selected.has(c.contentId));
      const s = await withKeepAwake(() => importFromCamera(picked, (done, total, name) => setProgress({ done, total, name }), controller.signal));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setNotice(`${s.imported} ${de.import.imported}, ${s.duplicates} ${de.import.duplicates}, ${s.inImmich} ${de.import.inImmich}, ${s.failed.length} ${de.import.failed}`);
      setSelected(new Set());
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setNotice(cameraErrorMessage(e));
    } finally {
      setProgress(null);
      setKeys(await originalKeys());
    }
  };

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + space.xs }]}>
        <IconButton name="chevron.left" label={de.common.back} onPress={() => router.back()} />
        <Text style={styles.title} accessibilityRole="header">
          {de.camera.browseTitle}
        </Text>
        {phase === 'ready' && (
          <Pressable testID="browse-all-new" accessibilityRole="button" disabled={!newIds.length} onPress={() => setSelected(new Set(newIds))} style={styles.headerAction}>
            <Text style={[styles.action, !newIds.length && { color: color.textTertiary }]}>{de.camera.allNew}</Text>
          </Pressable>
        )}
      </View>

      {phase === 'loading' && (
        <View style={styles.center}>
          <ActivityIndicator color={color.textSecondary} />
          <Text style={styles.caption}>{de.camera.loadingContents}</Text>
          <Text style={[styles.caption, styles.hint]}>{de.camera.loadingHint}</Text>
        </View>
      )}
      {phase === 'error' && (
        <View style={styles.center}>
          <Text style={[styles.body, { color: color.danger, textAlign: 'center' }]}>{error}</Text>
          {!!errorHint && <Text style={[styles.caption, styles.hint]}>{errorHint}</Text>}
          <PrimaryButton testID="browse-retry" variant="secondary" label={de.camera.retry} onPress={() => {
              setPhase('loading');
              setAttempt((n) => n + 1);
            }} />
        </View>
      )}
      {phase === 'ready' && (
        <>
          <Text style={[styles.caption, styles.notice]} testID="browse-hint">{`${via === 'camera' ? de.camera.viaCamera : de.camera.viaHome} ${de.camera.browseHint}`}</Text>
          {!!notice && <Text style={[styles.caption, styles.notice]}>{notice}</Text>}
          {contents.length === 0 ? (
            <View style={styles.center}>
              <Text style={styles.caption}>{de.camera.emptyContents}</Text>
            </View>
          ) : (
            <FlatList
              data={contents}
              keyExtractor={(c) => String(c.contentId)}
              numColumns={GRID_COLUMNS}
              columnWrapperStyle={{ gap: GRID_GAP }}
              contentContainerStyle={{ gap: GRID_GAP, paddingBottom: insets.bottom + 96 }}
              extraData={[selected, keys, !!progress]}
              renderItem={({ item }) => (
                <Cell content={item} size={size} isNew={!isKnownContent(item, keys)} selected={selected.has(item.contentId)} paused={!!progress} onPress={toggle} />
              )}
            />
          )}
          {selected.size > 0 && !progress && (
            <GlassBar style={[styles.bar, { bottom: insets.bottom + space.sm }]}>
              <PrimaryButton testID="browse-import" flex label={de.camera.importSelection(selected.size)} onPress={() => void importSelection()} />
            </GlassBar>
          )}
        </>
      )}

      {progress && (
        <View style={styles.overlay}>
          <View style={styles.card}>
            <Text style={styles.body}>{de.import.importing}</Text>
            <Text style={styles.caption} accessibilityLiveRegion="polite">
              {de.import.progress(progress.done, progress.total)}
            </Text>
            <Text style={styles.caption} numberOfLines={1}>
              {progress.name}
            </Text>
            <PrimaryButton testID="browse-cancel" variant="secondary" label={de.import.cancel} onPress={() => abort.current?.abort()} />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.xs, gap: space.xs },
  title: { ...type.title, color: color.text, flex: 1 },
  headerAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.sm },
  action: { ...type.callout, color: color.accent },
  body: { ...type.body, color: color.text },
  caption: { ...type.caption, color: color.textSecondary },
  hint: { textAlign: 'center', color: color.textTertiary },
  notice: { paddingHorizontal: space.md, paddingVertical: space.xs },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.lg },
  bottom: { position: 'absolute', left: space.xxs, right: space.xxs, bottom: space.xxs, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  newMark: { ...type.micro, color: color.onAccent, backgroundColor: color.accent, borderRadius: radius.pill, paddingHorizontal: space.xs, paddingVertical: 2, overflow: 'hidden' },
  check: { position: 'absolute', top: space.xxs, right: space.xxs, width: 22, height: 22, borderRadius: radius.pill, borderWidth: 1.5, borderColor: color.text, alignItems: 'center', justifyContent: 'center' },
  bar: { position: 'absolute', left: space.md, right: space.md, padding: space.xxs },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: color.overlay, alignItems: 'center', justifyContent: 'center', padding: space.lg },
  card: { backgroundColor: color.surface, borderRadius: radius.md, padding: space.md, gap: space.sm, alignSelf: 'stretch' },
});
