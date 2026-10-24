/* eslint-disable react-hooks/immutability -- Reanimated shared values are written from handlers and effects by design */
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import * as Engine from 'image-engine';
import { router } from 'expo-router';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, ZoomIn, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassBar } from '@/components/GlassBar';
import { IconButton } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { aspectValue, fitAspect, FULL_RECT, isFull, type Rect } from '@/components/editor/crop';
import { CropOverlay } from '@/components/editor/CropOverlay';
import { AutoPanel, type AutoState } from '@/components/editor/AutoPanel';
import { GradingPanel } from '@/components/editor/GradingPanel';
import { Histogram, type HistMode } from '@/components/editor/Histogram';
import { BlurPanel, useBlurTool } from '@/components/editor/BlurPanel';
import { MasksPanel } from '@/components/editor/MasksPanel';
import { useMaskTool } from '@/components/editor/useMasks';
import { ModelSheet } from '@/components/ModelSheet';
import { DEPTH_ID, SAM_ID } from '@/features/models/useModel';
import { LooksPanel } from '@/components/editor/LooksPanel';
import { SubjectPanel, type MaskStatus } from '@/components/editor/SubjectPanel';
import { ColorPanel, CropPanel, CurvePanel, DetailsPanel, EffectsPanel, LightPanel } from '@/components/editor/ToolPanels';
import { TOOLBAR_H, ToolBar } from '@/components/editor/ToolBar';
import { useLooks, type LookItem } from '@/components/editor/useLooks';
import { color, motion, radius, space, type } from '@/design/tokens';
import { historyReducer, initHistory } from '@/features/editor/history';
import { useEditClipboard } from '@/features/editor/clipboard';
import { blendRecipes, recipeKey, scaleAuto } from '@/features/editor/looks';
import { isNeutral, mergeRecipe, NEUTRAL_RECIPE, type Aspect, type Recipe } from '@/features/editor/recipe';
import { toolReset, toolTouched, type Tool } from '@/features/editor/tools';
import { saveEdit } from '@/features/export/export';
import { createPreset } from '@/features/library/repo';
import de from '@/i18n/de';
import type { Photo } from '@/lib/db';
import { removeFile } from '@/lib/fs';

const REVEAL_MS = 480;
const HEADER_H = 40;
const MASK_SIZE = 768;

type LookState = { id: string; base: Recipe; target: Recipe; amount: number; key: string };
type HistOption = HistMode | 'off';
const NEXT_HIST: Record<HistOption, HistOption> = { off: 'luma', luma: 'rgb', rgb: 'off' };

export function Editor({ cover, srcUri }: { cover: Photo; srcUri: string }) {
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [initial] = useState<Recipe>(() => cover.recipe ?? NEUTRAL_RECIPE);
  const [history, dispatch] = useReducer(historyReducer, initial, initHistory);
  const recipe = history.present;
  const dirty = recipeKey(recipe) !== recipeKey(initial); // clamped + key-order independent, so undo back to the start is clean
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [tool, setTool] = useState<Tool>('light');
  const [aspect, setAspect] = useState<Aspect>(initial.crop?.aspect ?? 'free');
  const [drawn, setDrawn] = useState(false); // the stored preview covers the Metal view until its first frame
  const [showOriginal, setShowOriginal] = useState(false);
  const [imgAspect, setImgAspect] = useState(cover.width && cover.height ? cover.width / cover.height : 1.5);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [saving, setSaving] = useState(false);
  const [histMode, setHistMode] = useState<HistOption>('luma');
  const [hist, setHist] = useState<Engine.Histogram | null>(null);
  const [hdrHeadroom, setHdrHeadroom] = useState(1);
  const [hdr, setHdr] = useState(false);

  // The crop and subject tools edit against the full image, so the rect and the mask have something to sit on.
  const cropping = tool === 'crop';
  const angle = recipe.crop?.angle ?? 0;
  const previewRecipe: Recipe = cropping
    ? { ...recipe, crop: angle ? { ...FULL_RECT, angle, aspect: 'free' } : null }
    : tool === 'subject' || tool === 'masks' || tool === 'blur' ? { ...recipe, crop: null } : recipe;
  const previewKey = JSON.stringify(previewRecipe);

  // The native view renders the latest recipe itself (no files); keep the object stable while its content is unchanged.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- previewKey is the content of previewRecipe
  const viewRecipe = useMemo(() => previewRecipe, [previewKey]);

  // Subject mask: computed once on first visit of the tool, shown as a fading tinted overlay.
  const [mask, setMask] = useState<Engine.SubjectMask | null | undefined>(undefined);
  const maskBusy = useRef(false);
  const maskFile = useRef<string | null>(null);
  const [maskSide, setMaskSide] = useState<'fg' | 'bg'>('fg');
  const maskOp = useSharedValue(0);
  const maskStyle = useAnimatedStyle(() => ({ opacity: maskOp.value }));
  useEffect(() => {
    if (tool !== 'subject' || mask !== undefined || maskBusy.current) return;
    maskBusy.current = true;
    Engine.subjectMask(srcUri, { maxDimension: MASK_SIZE })
      .then((m) => {
        if (!mounted.current) return m && removeFile(m.uri);
        maskFile.current = m?.uri ?? null;
        setMask(m);
      })
      .catch(() => mounted.current && setMask(null))
      .finally(() => {
        maskBusy.current = false;
      });
  }, [tool, mask, srcUri]);
  useEffect(() => () => removeFile(maskFile.current), []);
  const flashMask = (side: 'fg' | 'bg') => {
    setMaskSide(side);
    maskOp.value = withSequence(withTiming(1, { duration: motion.base }), withDelay(1400, withTiming(0, { duration: motion.slow })));
  };
  useEffect(() => {
    if (tool === 'subject' && mask) {
      maskOp.value = withSequence(withTiming(1, { duration: motion.base }), withDelay(1400, withTiming(0, { duration: motion.slow })));
    } else maskOp.value = withTiming(0, { duration: motion.fast });
  }, [tool, mask, maskOp]);

  // Tap-to-select masks: taps on the photo become SAM prompts (normalized to the uncropped image, which this tool shows in full).
  const touch = useRef<{ t: number; x: number; y: number } | null>(null);
  const masksTool = useMaskTool({ srcUri, recipe, dispatch, active: tool === 'masks' });
  const blurTool = useBlurTool({ recipe, dispatch, active: tool === 'blur' });
  const overlayOp = useSharedValue(0);
  const overlayStyle = useAnimatedStyle(() => ({ opacity: overlayOp.value }));
  const overlayOn = tool === 'masks' && masksTool.showOverlay && !!masksTool.overlay && !masksTool.picking;
  useEffect(() => {
    overlayOp.value = withTiming(overlayOn ? 1 : 0, { duration: motion.base });
  }, [overlayOn, overlayOp]);
  const rect: Rect = recipe.crop ?? FULL_RECT;
  const writeCrop = (r: Rect, a: number, asp: Aspect, commit: boolean) =>
    dispatch({ type: 'set', key: 'crop', value: isFull(r) && a === 0 ? null : { ...r, angle: a, aspect: asp }, commit });
  const ratio = aspectValue(aspect, imgAspect);

  const onAspect = (a: Aspect) => {
    setAspect(a);
    const r = aspectValue(a, imgAspect);
    writeCrop(r ? fitAspect(rect, r, imgAspect) : rect, angle, a, true);
  };

  // Auto: our own histogram analysis; the strength slider rescales the patch relative to the pre-auto recipe.
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoSubject, setAutoSubject] = useState(false);
  const [autoNothing, setAutoNothing] = useState(false);
  const [auto, setAuto] = useState<(AutoState & { key: string }) | null>(null);
  const [scene, setScene] = useState<Engine.Scene | null>(null);
  const autoResults = useRef(new Map<boolean, Awaited<ReturnType<typeof Engine.autoEnhance>>>());
  const measure = async (subject: boolean) => {
    let r = autoResults.current.get(subject);
    if (!r) {
      r = await Engine.autoEnhance(srcUri, { subject });
      autoResults.current.set(subject, r);
    }
    const { scene: found, ...patch } = r; // scene is not a recipe field
    return { patch, scene: found ?? null };
  };
  const autoActive = auto && recipeKey(recipe) === auto.key ? auto : null;

  const reveal = (from: Recipe, to: Recipe) =>
    new Promise<void>((resolve) => {
      if (reduceMotion) {
        dispatch({ type: 'patch', patch: to, commit: true });
        return resolve();
      }
      const t0 = Date.now();
      let last = 0;
      const tick = () => {
        const p = Math.min(1, (Date.now() - t0) / REVEAL_MS);
        if (p === 1 || !mounted.current) {
          dispatch({ type: 'patch', patch: to, commit: true });
          return resolve();
        }
        if (Date.now() - last > 90) {
          last = Date.now();
          dispatch({ type: 'patch', patch: blendRecipes(from, to, 1 - (1 - p) ** 3), commit: false });
        }
        requestAnimationFrame(tick);
      };
      tick();
    });

  const onAuto = async () => {
    setAutoBusy(true);
    setAutoNothing(false);
    try {
      const { patch, scene: found } = await measure(autoSubject);
      setScene(found);
      const base = autoActive?.base ?? recipe;
      const strength = autoActive?.strength ?? 100;
      const target = scaleAuto(base, patch, strength / 100);
      if (recipeKey(target) === recipeKey(base)) {
        setAutoNothing(true);
      } else {
        await reveal(recipe, target);
        setAuto({ base, patch, strength, key: recipeKey(target) });
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(de.common.error, de.editor.autoFailed);
    } finally {
      setAutoBusy(false);
    }
  };
  const onStrength = (v: number, commit: boolean) => {
    if (!autoActive) return;
    const next = scaleAuto(autoActive.base, autoActive.patch, v / 100);
    dispatch({ type: 'patch', patch: next, commit });
    setAuto({ ...autoActive, strength: v, key: recipeKey(next) });
  };

  // Looks: blend from the recipe before the look to the look; picking another look starts from the same base again.
  const [look, setLook] = useState<LookState | null>(null);
  const lookActive = look && recipeKey(recipe) === look.key ? look : null;
  const { items, thumbs, reload } = useLooks(srcUri, tool === 'looks', lookActive?.base ?? recipe, scene);
  useEffect(() => {
    if (tool === 'looks' && !scene) void measure(false).then((r) => mounted.current && setScene(r.scene)).catch(() => undefined);
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps -- scene detection only matters for the recommendation order
  const pickLook = (item: LookItem) => {
    const base = lookActive?.base ?? recipe;
    const target = item.target(base);
    void Haptics.selectionAsync();
    dispatch({ type: 'patch', patch: target, commit: true });
    setLook({ id: item.id, base, target, amount: 100, key: recipeKey(target) });
  };
  const setLookAmount = (v: number, commit: boolean) => {
    if (!lookActive) return;
    const next = blendRecipes(lookActive.base, lookActive.target, v / 100);
    dispatch({ type: 'patch', patch: next, commit });
    setLook({ ...lookActive, amount: v, key: recipeKey(next) });
  };

  const copyEdit = async () => {
    try {
      const { patch } = await measure(false);
      useEditClipboard.setState({ clip: { recipe, auto: mergeRecipe(NEUTRAL_RECIPE, patch) } });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(de.editor.copyEdit, de.editor.copiedEdit);
    } catch {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(de.common.error, de.editor.autoFailed);
    }
  };

  const resetTool = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (tool === 'auto') return dispatch({ type: 'reset' });
    if (tool === 'crop') setAspect('free');
    dispatch({ type: 'patch', patch: toolReset(tool), commit: true });
  };
  const canReset = tool === 'auto' ? !isNeutral(recipe) : toolTouched(tool, recipe);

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
  const sheetH = Math.min(Math.round(win.height * 0.46), 420) + insets.bottom; // fixed: switching tools never moves the photo
  const panelH = sheetH - insets.bottom - TOOLBAR_H - HEADER_H;
  const panelW = win.width - 2 * space.md;
  const curveSize = Math.max(120, Math.min(220, panelW, panelH - 56));
  const showBox = area.w > 0;
  const fitBox = { position: 'absolute', left: (area.w - fitW) / 2, top: (area.h - fitH) / 2, width: fitW, height: fitH } as const;
  const inverted = maskSide === 'bg';
  const maskStatus: MaskStatus = mask === undefined ? 'loading' : mask ? 'ready' : 'none';

  return (
    <View style={styles.screen}>
      <View style={[styles.top, { paddingTop: insets.top + space.xxs }]} pointerEvents="box-none">
        <GlassBar>
          <PrimaryButton testID="editor-cancel" variant="ghost" label={de.common.cancel} onPress={cancel} disabled={saving} />
        </GlassBar>
        <GlassBar>
          <IconButton name="arrow.uturn.backward" label={de.editor.undo} disabled={!history.past.length && !history.pending} onPress={() => dispatch({ type: 'undo' })} />
          <IconButton name="arrow.uturn.forward" label={de.editor.redo} disabled={!history.future.length} onPress={() => dispatch({ type: 'redo' })} />
          <IconButton testID="editor-copy" name="doc.on.doc" label={de.editor.copyEdit} onPress={() => void copyEdit()} />
        </GlassBar>
        <PrimaryButton testID="editor-done" label={de.common.done} onPress={() => void finish()} busy={saving} />
      </View>

      <View style={styles.preview} onLayout={(e) => setArea({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        <Pressable
          testID="editor-preview"
          style={StyleSheet.absoluteFill}
          onLongPress={() => {
            if (cropping) return;
            void Haptics.selectionAsync();
            if (tool === 'subject' && mask) {
              maskOp.value = withTiming(1, { duration: motion.fast });
            } else setShowOriginal(true);
          }}
          onPressOut={() => {
            setShowOriginal(false);
            if (tool === 'subject' && mask) maskOp.value = withDelay(300, withTiming(0, { duration: motion.slow }));
          }}
          delayLongPress={200}
          accessibilityLabel={de.editor.compare}
        >
          <Engine.ImageEngineView
            src={srcUri}
            recipe={viewRecipe}
            showOriginal={showOriginal}
            hdr={hdr}
            histogram={histMode !== 'off' && !cropping}
            style={[StyleSheet.absoluteFill, { backgroundColor: color.bg }]}
            onRendered={(e) => {
              const { aspect, headroom } = e.nativeEvent;
              if (aspect > 0) setImgAspect(aspect);
              setHdrHeadroom(headroom);
              setDrawn(true);
            }}
            onHistogram={(e) => setHist(e.nativeEvent)}
          />
          {!drawn && <Image source={{ uri: cover.previewUri }} cachePolicy="memory" contentFit="contain" transition={0} style={StyleSheet.absoluteFill} pointerEvents="none" />}
        </Pressable>

        {showBox && cropping && (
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

        {showBox && tool === 'subject' && mask && (
          // White = subject. Screen-blended onto the photo: the mask is tinted by the multiplied accent layer, black changes nothing.
          <Animated.View
            pointerEvents="none"
            accessibilityLabel={de.editor.subject.maskLabel}
            style={[fitBox, styles.mask, maskStyle]}
          >
            <View style={[StyleSheet.absoluteFill, { backgroundColor: inverted ? color.text : color.bg }]} />
            <Image source={{ uri: mask.uri }} contentFit="fill" transition={0} style={[StyleSheet.absoluteFill, inverted && { mixBlendMode: 'difference' }]} />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: color.accent, mixBlendMode: 'multiply' }]} />
          </Animated.View>
        )}

        {showBox && (tool === 'masks' || tool === 'blur') && (
          // Raw touch events: a tap = touch that ends within 300 ms and 12 px of where it began (works without a responder grab).
          <View
            testID={tool === 'masks' ? 'mask-canvas' : 'blur-canvas'}
            style={fitBox}
            accessible
            accessibilityRole="button"
            accessibilityLabel={tool === 'masks' ? de.editor.masks.pickHint : de.editor.blur.hint}
            onTouchStart={(e) => {
              touch.current = { t: Date.now(), x: e.nativeEvent.locationX, y: e.nativeEvent.locationY };
            }}
            onTouchEnd={(e) => {
              const s = touch.current;
              touch.current = null;
              const { locationX: x, locationY: y } = e.nativeEvent;
              if (s && Date.now() - s.t < 300 && Math.hypot(x - s.x, y - s.y) < 12) (tool === 'masks' ? masksTool : blurTool).tap(x / fitW, y / fitH);
            }}
          >
            {tool === 'blur' && blurTool.lb.focus && (
              <Animated.View
                testID="blur-focus-marker"
                pointerEvents="none"
                entering={ZoomIn.duration(motion.base)}
                accessibilityLabel={de.editor.blur.focusLabel}
                style={[styles.focus, { left: blurTool.lb.focus.x * fitW - 14, top: blurTool.lb.focus.y * fitH - 14 }]}
              />
            )}
            {tool === 'masks' && masksTool.overlay && (
              <Animated.View pointerEvents="none" accessibilityLabel={de.editor.masks.overlayLabel} style={[StyleSheet.absoluteFill, styles.mask, overlayStyle]}>
                <View style={[StyleSheet.absoluteFill, { backgroundColor: masksTool.selected?.invert ? color.text : color.bg }]} />
                <Image source={{ uri: masksTool.overlay }} contentFit="fill" transition={motion.base} style={[StyleSheet.absoluteFill, masksTool.selected?.invert && { mixBlendMode: 'difference' }]} />
                <View style={[StyleSheet.absoluteFill, { backgroundColor: color.accent, mixBlendMode: 'multiply' }]} />
              </Animated.View>
            )}
            {tool === 'masks' && masksTool.selected?.prompts.map((p, i) => (
              <Animated.View
                key={`${masksTool.selected?.id}-${i}`}
                pointerEvents="none"
                entering={ZoomIn.duration(motion.base)}
                accessibilityLabel={p.positive ? de.editor.masks.pointAdd : de.editor.masks.pointSubtract}
                style={[styles.point, { left: p.x * fitW - 7, top: p.y * fitH - 7, backgroundColor: p.positive ? color.success : color.danger }]}
              />
            ))}
          </View>
        )}

        {histMode !== 'off' && !cropping && (
          <Animated.View entering={FadeIn.duration(motion.base)} style={[styles.hist, { left: (area.w - fitW) / 2 + space.sm, top: (area.h - fitH) / 2 + space.sm }]} pointerEvents="none">
            <Histogram data={hist} mode={histMode} />
          </Animated.View>
        )}

        <GlassBar style={styles.histButton}>
          <IconButton
            testID="editor-histogram"
            name="chart.bar"
            label={`${de.editor.histogram.toggle}: ${histMode === 'off' ? de.common.reset : de.editor.histogram[histMode]}`}
            tint={histMode === 'off' ? color.textSecondary : color.text}
            onPress={() => setHistMode((m) => NEXT_HIST[m])}
          />
          {hdrHeadroom > 1 && (
            <IconButton
              testID="editor-hdr"
              name={hdr ? 'sun.max.fill' : 'sun.max'}
              label={de.editor.hdr}
              selected={hdr}
              tint={hdr ? color.accent : color.textSecondary}
              onPress={() => setHdr((v) => !v)}
            />
          )}
        </GlassBar>
        <GlassBar style={styles.compare}>
          <IconButton
            testID="editor-compare"
            name="square.split.2x1"
            label={de.editor.compare}
            tint={color.text}
            onPressIn={() => setShowOriginal(true)}
            onPressOut={() => setShowOriginal(false)}
          />
        </GlassBar>
      </View>

      <View style={[styles.sheet, { height: sheetH, paddingBottom: insets.bottom }]}>
        <View style={styles.header}>
          <Text style={[type.callout, { color: color.text }]}>{de.editor.tools[tool]}</Text>
          {canReset && (
            <Animated.View entering={FadeIn.duration(motion.fast)}>
              <PrimaryButton testID="tool-reset" variant="ghost" label={tool === 'auto' ? de.editor.resetAll : de.common.reset} onPress={resetTool} />
            </Animated.View>
          )}
        </View>
        <Animated.View key={tool} entering={FadeIn.duration(motion.base)} style={{ height: panelH }}>
          <ScrollView contentContainerStyle={styles.panel} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {tool === 'auto' && (
              <AutoPanel
                busy={autoBusy}
                state={autoActive}
                recipe={recipe}
                scene={scene}
                subject={autoSubject}
                nothing={autoNothing}
                onSubject={(v) => {
                  setAutoSubject(v);
                  setAutoNothing(false);
                }}
                onAuto={() => void onAuto()}
                onStrength={(v) => onStrength(v, false)}
                onStrengthCommit={() => dispatch({ type: 'commit' })}
              />
            )}
            {tool === 'light' && <LightPanel recipe={recipe} dispatch={dispatch} />}
            {tool === 'color' && <ColorPanel recipe={recipe} dispatch={dispatch} />}
            {tool === 'effects' && <EffectsPanel recipe={recipe} dispatch={dispatch} />}
            {tool === 'details' && <DetailsPanel recipe={recipe} dispatch={dispatch} />}
            {tool === 'grading' && <GradingPanel recipe={recipe} dispatch={dispatch} width={panelW} />}
            {tool === 'curve' && <CurvePanel recipe={recipe} dispatch={dispatch} size={curveSize} />}
            {tool === 'subject' && <SubjectPanel recipe={recipe} dispatch={dispatch} status={maskStatus} onShowMask={flashMask} />}
            {tool === 'masks' && <MasksPanel tool={masksTool} dispatch={dispatch} />}
            {tool === 'blur' && <BlurPanel tool={blurTool} dispatch={dispatch} />}
            {tool === 'crop' && (
              <CropPanel
                aspect={aspect}
                angle={angle}
                onAspect={onAspect}
                onAngle={(a) => writeCrop(rect, a, aspect, false)}
                onAngleCommit={() => dispatch({ type: 'commit' })}
              />
            )}
            {tool === 'looks' && (
              <LooksPanel
                items={items}
                thumbs={thumbs}
                scene={scene}
                selectedId={lookActive?.id ?? null}
                amount={lookActive?.amount ?? 100}
                onPick={pickLook}
                onAmount={(v) => setLookAmount(v, false)}
                onAmountCommit={() => dispatch({ type: 'commit' })}
                onSave={(name) => void createPreset(name, { ...recipe, crop: null, masks: [] }).then(reload)}
              />
            )}
          </ScrollView>
        </Animated.View>
        <ModelSheet id={SAM_ID} visible={masksTool.sheet} onClose={masksTool.closeSheet} onReady={masksTool.onReady} />
        <ModelSheet id={DEPTH_ID} visible={blurTool.sheet} onClose={blurTool.closeSheet} onReady={blurTool.onReady} />
        <ToolBar tool={tool} onSelect={setTool} recipe={recipe} width={win.width} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  preview: { flex: 1 },
  top: { paddingHorizontal: space.sm, paddingBottom: space.xxs, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  compare: { position: 'absolute', right: space.sm, bottom: space.sm },
  histButton: { position: 'absolute', left: space.sm, bottom: space.sm },
  hist: { position: 'absolute' },
  point: { position: 'absolute', width: 14, height: 14, borderRadius: radius.pill, borderWidth: 2, borderColor: color.text },
  focus: { position: 'absolute', width: 28, height: 28, borderRadius: radius.pill, borderWidth: 2, borderColor: color.text },
  mask: { mixBlendMode: 'screen', isolation: 'isolate' },
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  header: { height: HEADER_H, paddingLeft: space.md, paddingRight: space.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  panel: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.xs },
});
