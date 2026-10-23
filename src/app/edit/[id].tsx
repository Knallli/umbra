import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import * as Engine from 'image-engine';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SFSymbol } from 'sf-symbols-typescript';
import { GlassBar } from '@/components/GlassBar';
import { Icon, IconButton } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { aspectValue, fitAspect, FULL_RECT, isFull, type Rect } from '@/components/editor/crop';
import { CropOverlay } from '@/components/editor/CropOverlay';
import { AutoPanel, ColorPanel, CropPanel, CurvePanel, HslPanel, LightPanel, LooksPanel } from '@/components/editor/ToolPanels';
import { color, radius, space, type } from '@/design/tokens';
import { historyReducer, initHistory } from '@/features/editor/history';
import { NEUTRAL_RECIPE, type Aspect, type Recipe } from '@/features/editor/recipe';
import { saveEdit } from '@/features/export/export';
import { ensureOriginal, pin, unpin } from '@/features/immich/offload';
import { getPair } from '@/features/library/repo';
import de from '@/i18n/de';
import type { Photo } from '@/lib/db';
import { removeFile } from '@/lib/fs';

const PREVIEW = { maxDimension: 1600, format: 'jpeg', quality: 0.85 } as const;
const DEBOUNCE_MS = 120;
const TAB_H = 64;

type Tool = 'auto' | 'light' | 'color' | 'curve' | 'hsl' | 'crop' | 'looks';
const TOOLS: { id: Tool; icon: SFSymbol }[] = [
  { id: 'auto', icon: 'wand.and.stars' },
  { id: 'light', icon: 'sun.max' },
  { id: 'color', icon: 'paintpalette' },
  { id: 'curve', icon: 'chart.xyaxis.line' },
  { id: 'hsl', icon: 'slider.horizontal.3' },
  { id: 'crop', icon: 'crop.rotate' },
  { id: 'looks', icon: 'camera.filters' },
];

type Source = { cover: Photo; srcUri: string };

export default function EditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [source, setSource] = useState<Source | 'error' | null>(null);

  useEffect(() => {
    let alive = true;
    let pinnedId: string | null = null;
    (async () => {
      const pair = await getPair(id);
      if (!pair) throw new Error('not found');
      const srcId = (pair.raw ?? pair.cover).id;
      if (alive) {
        pin(srcId); // offload must not delete the original while it is being edited
        pinnedId = srcId;
      }
      const srcUri = await ensureOriginal(srcId);
      if (alive) setSource({ cover: pair.cover, srcUri });
    })().catch(() => alive && setSource('error'));
    return () => {
      alive = false;
      if (pinnedId) unpin(pinnedId);
    };
  }, [id]);

  if (source && source !== 'error') return <Editor cover={source.cover} srcUri={source.srcUri} />;
  return (
    <View style={[styles.screen, styles.center]}>
      {source === 'error' ? (
        <>
          <Text style={[type.body, { color: color.textSecondary }]}>{de.editor.loadFailed}</Text>
          <PrimaryButton variant="secondary" label={de.common.back} onPress={() => router.back()} />
        </>
      ) : (
        <ActivityIndicator color={color.text} />
      )}
    </View>
  );
}

function Editor({ cover, srcUri }: Source) {
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const [initial] = useState<Recipe>(() => cover.recipe ?? NEUTRAL_RECIPE);
  const [history, dispatch] = useReducer(historyReducer, initial, initHistory);
  const recipe = history.present;
  const dirty = JSON.stringify(recipe) !== JSON.stringify(initial);

  const [tool, setTool] = useState<Tool>('light');
  const [collapsed, setCollapsed] = useState(false);
  const [aspect, setAspect] = useState<Aspect>(initial.crop?.aspect ?? 'free');
  const [rendered, setRendered] = useState<string | null>(null);
  const [originalUri, setOriginalUri] = useState<string | null>(cover.recipe ? null : cover.previewUri);
  const [showOriginal, setShowOriginal] = useState(false);
  const [imgAspect, setImgAspect] = useState(cover.width && cover.height ? cover.width / cover.height : 1.5);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [autoBusy, setAutoBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  // The crop tool edits against the straightened but uncropped image, so the rect has something to sit on.
  const cropping = tool === 'crop';
  const angle = recipe.crop?.angle ?? 0;
  const previewRecipe: Recipe = cropping ? { ...recipe, crop: angle ? { ...FULL_RECT, angle, aspect: 'free' } : null } : recipe;
  const previewKey = JSON.stringify(previewRecipe);

  // Debounced preview render; results of superseded requests are dropped.
  // Each render is a new cache file: delete superseded/late ones, and the last one on unmount.
  const requestId = useRef(0);
  const current = useRef<string | null>(null);
  useEffect(() => {
    const mine = ++requestId.current;
    const timer = setTimeout(() => {
      Engine.render(srcUri, JSON.parse(previewKey) as Recipe, PREVIEW)
        .then((uri) => {
          if (mine !== requestId.current) return removeFile(uri);
          removeFile(current.current);
          current.current = uri;
          setRendered(uri);
        })
        .catch((e) => console.warn(de.editor.renderFailed, e));
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [srcUri, previewKey]);
  useEffect(
    () => () => {
      requestId.current++; // a render still in flight deletes itself
      removeFile(current.current);
    },
    [],
  );

  // True "before" image: the stored preview already contains a saved edit, so render the source untouched once.
  useEffect(() => {
    if (!cover.recipe) return;
    let alive = true;
    let made: string | null = null;
    Engine.render(srcUri, null, PREVIEW)
      .then((uri) => {
        if (!alive) return removeFile(uri);
        made = uri;
        setOriginalUri(uri);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      removeFile(made);
    };
  }, [srcUri, cover.recipe]);

  const rect: Rect = recipe.crop ?? FULL_RECT;
  const writeCrop = (r: Rect, a: number, asp: Aspect, commit: boolean) =>
    dispatch({ type: 'set', key: 'crop', value: isFull(r) && a === 0 ? null : { ...r, angle: a, aspect: asp }, commit });
  const ratio = aspectValue(aspect, imgAspect);

  const onAspect = (a: Aspect) => {
    setAspect(a);
    const r = aspectValue(a, imgAspect);
    writeCrop(r ? fitAspect(rect, r, imgAspect) : rect, angle, a, true);
  };

  const onAuto = async () => {
    setAutoBusy(true);
    try {
      dispatch({ type: 'patch', patch: await Engine.autoEnhance(srcUri), commit: true });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(de.common.error, de.editor.autoFailed);
    } finally {
      setAutoBusy(false);
    }
  };

  const cancel = () => {
    if (!dirty) return router.back();
    Alert.alert(de.editor.discardTitle, de.editor.discardBody, [
      { text: de.editor.keepEditing, style: 'cancel' },
      { text: de.editor.discard, style: 'destructive', onPress: () => router.back() },
    ]);
  };

  const finish = async () => {
    if (!dirty) return router.back();
    setSaving(true);
    try {
      await saveEdit(cover.id, recipe);
      router.back();
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(de.common.error, `${de.editor.saveFailed} ${e instanceof Error ? e.message : ''}`.trim());
      setSaving(false);
    }
  };

  // Displayed (contain-fit) image box inside the preview area.
  const fitW = area.w / area.h > imgAspect ? area.h * imgAspect : area.w;
  const fitH = area.w / area.h > imgAspect ? area.h : area.w / imgAspect;
  const panelMax = win.height * 0.5 - TAB_H - insets.bottom;
  const curveSize = Math.min(220, win.width - 2 * space.md);
  const cropRect = cropping && area.w > 0;

  return (
    <View style={styles.screen}>
      <View style={[styles.top, { paddingTop: insets.top + space.xxs }]} pointerEvents="box-none">
        <GlassBar>
          <PrimaryButton variant="ghost" label={de.common.cancel} onPress={cancel} disabled={saving} />
        </GlassBar>
        <GlassBar>
          <IconButton name="arrow.uturn.backward" label={de.editor.undo} disabled={!history.past.length && !history.pending} onPress={() => dispatch({ type: 'undo' })} />
          <IconButton name="arrow.uturn.forward" label={de.editor.redo} disabled={!history.future.length} onPress={() => dispatch({ type: 'redo' })} />
        </GlassBar>
        <PrimaryButton label={de.common.done} onPress={() => void finish()} busy={saving} />
      </View>

      <View style={styles.preview} onLayout={(e) => setArea({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onLongPress={() => {
            if (!cropping) {
              void Haptics.selectionAsync();
              setShowOriginal(true);
            }
          }}
          onPressOut={() => setShowOriginal(false)}
          delayLongPress={200}
          accessibilityLabel={de.editor.compare}
        >
          <Image
            source={{ uri: rendered ?? cover.previewUri }}
            cachePolicy="memory"
            contentFit="contain"
            transition={0}
            style={StyleSheet.absoluteFill}
            onLoad={(e) => e.source.width && e.source.height && setImgAspect(e.source.width / e.source.height)}
          />
          {showOriginal && originalUri && <Image source={{ uri: originalUri }} cachePolicy="memory" contentFit="contain" transition={0} style={StyleSheet.absoluteFill} />}
        </Pressable>

        {cropRect && (
          <View style={{ position: 'absolute', left: (area.w - fitW) / 2, top: (area.h - fitH) / 2 }} pointerEvents="box-none">
            <CropOverlay
              width={fitW}
              height={fitH}
              rect={rect}
              ratio={ratio}
              imageAspect={imgAspect}
              onChange={(r) => writeCrop(r, angle, aspect, false)}
              onCommit={() => dispatch({ type: 'commit' })}
            />
          </View>
        )}

        <GlassBar style={styles.compare}>
          <IconButton
            name="square.split.2x1"
            label={de.editor.compare}
            tint={color.text}
            onPressIn={() => setShowOriginal(true)}
            onPressOut={() => setShowOriginal(false)}
          />
        </GlassBar>
      </View>

      <View style={[styles.sheet, { paddingBottom: insets.bottom }]}>
        {!collapsed && (
          <ScrollView style={{ maxHeight: panelMax }} contentContainerStyle={styles.panel} keyboardShouldPersistTaps="handled">
            {tool === 'auto' && <AutoPanel busy={autoBusy} onAuto={() => void onAuto()} dispatch={dispatch} />}
            {tool === 'light' && <LightPanel recipe={recipe} dispatch={dispatch} />}
            {tool === 'color' && <ColorPanel recipe={recipe} dispatch={dispatch} />}
            {tool === 'curve' && <CurvePanel recipe={recipe} dispatch={dispatch} size={curveSize} />}
            {tool === 'hsl' && <HslPanel recipe={recipe} dispatch={dispatch} />}
            {tool === 'crop' && (
              <CropPanel
                aspect={aspect}
                angle={angle}
                onAspect={onAspect}
                onAngle={(a) => writeCrop(rect, a, aspect, false)}
                onAngleCommit={() => dispatch({ type: 'commit' })}
                onReset={() => {
                  setAspect('free');
                  dispatch({ type: 'set', key: 'crop', value: null, commit: true });
                }}
              />
            )}
            {tool === 'looks' && <LooksPanel recipe={recipe} dispatch={dispatch} />}
          </ScrollView>
        )}
        <View style={styles.tabs} accessibilityRole="tablist">
          {TOOLS.map((t) => {
            const on = t.id === tool;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityLabel={de.editor.tools[t.id]}
                accessibilityState={{ selected: on }}
                onPress={() => (on ? setCollapsed((c) => !c) : (setTool(t.id), setCollapsed(false)))}
                style={styles.tab}
              >
                <Icon name={t.icon} tint={on ? color.accent : color.textSecondary} />
                {on && <Text style={[type.caption, { color: color.accent }]}>{de.editor.tools[t.id]}</Text>}
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  center: { alignItems: 'center', justifyContent: 'center', gap: space.md },
  preview: { flex: 1 },
  top: { paddingHorizontal: space.sm, paddingBottom: space.xxs, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  compare: { position: 'absolute', right: space.sm, bottom: space.sm },
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  panel: { paddingHorizontal: space.md, paddingTop: space.md, gap: space.xs },
  tabs: { height: TAB_H, flexDirection: 'row' },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', gap: 2 },
});
