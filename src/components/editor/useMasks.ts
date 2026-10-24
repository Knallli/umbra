import * as Haptics from 'expo-haptics';
import * as Engine from 'image-engine';
import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react';
import { Alert } from 'react-native';
import type { HistoryAction } from '@/features/editor/history';
import { addPrompt, canAddMask, createMask, duplicateMask, freeName, newMaskId, patchMask } from '@/features/editor/masks';
import type { Mask, Recipe } from '@/features/editor/recipe';
import { SAM_ID, useModels } from '@/features/models/useModel';
import de from '@/i18n/de';
import { removeFile } from '@/lib/fs';

export type MaskStatus = 'idle' | 'encoding' | 'working' | 'nothing' | 'failed';

/** State of the tap-to-select tool: which mask is edited, the live overlay for its prompts, the model download sheet. */
export function useMaskTool({ srcUri, recipe, dispatch, active }: { srcUri: string; recipe: Recipe; dispatch: Dispatch<HistoryAction>; active: boolean }) {
  const masks = recipe.masks ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pick, setPicking] = useState(false);
  const [subtract, setSubtract] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [encoded, setEncoded] = useState<{ src: string; ok: boolean } | null>(null);
  const [result, setResult] = useState<{ key: string; uri: string | null; ok: boolean } | null>(null);
  const ready = useModels((s) => s.models[SAM_ID]?.phase === 'ready');
  const refresh = useModels((s) => s.refresh);
  const encoding = useRef<string | null>(null);
  const seq = useRef(0);
  const file = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      removeFile(file.current);
    };
  }, []);

  const selected = masks.find((m) => m.id === selectedId) ?? null;
  const picking = pick && active;
  useEffect(() => {
    if (active) void refresh(SAM_ID);
  }, [active, refresh]);

  // Encode the image once the tool is open and the model exists, so the first tap is cheap.
  useEffect(() => {
    if (!active || !ready || encoding.current === srcUri) return;
    encoding.current = srcUri;
    Engine.maskEncode(srcUri)
      .then(() => mounted.current && setEncoded({ src: srcUri, ok: true }))
      .catch(() => {
        encoding.current = null;
        if (mounted.current) setEncoded({ src: srcUri, ok: false });
      });
  }, [active, ready, srcUri]);

  // Overlay of the selected mask: recomputed per prompt change; stale results are dropped.
  const key = selected ? `${selected.id}:${JSON.stringify(selected.prompts)}` : '';
  useEffect(() => {
    if (!active || !selected || !ready) return;
    const my = ++seq.current;
    const prompts = selected.prompts;
    Engine.maskFromPrompts(srcUri, prompts)
      .then((m) => {
        if (!mounted.current || my !== seq.current) return m && removeFile(m.uri);
        removeFile(file.current);
        file.current = m?.uri ?? null;
        setResult({ key, uri: m?.uri ?? null, ok: true });
      })
      .catch(() => mounted.current && my === seq.current && setResult({ key, uri: null, ok: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the content of selected.prompts
  }, [active, ready, srcUri, key]);

  const overlay = selected ? (result?.uri ?? null) : null;
  const status: MaskStatus = !active || !ready ? 'idle'
    : encoded?.src === srcUri && !encoded.ok ? 'failed'
    : encoded?.src !== srcUri ? 'encoding'
    : selected && result?.key !== key ? 'working'
    : selected && result && !result.ok ? 'failed'
    : selected && result && !result.uri ? 'nothing' : 'idle';

  const write = (next: Mask[], commit = true) => dispatch({ type: 'set', key: 'masks', value: next, commit });
  const update = (id: string, patch: Partial<Mask>, commit = true) => write(patchMask(masks, id, patch), commit);

  const startNew = () => {
    if (!canAddMask(masks)) return Alert.alert(de.editor.masks.limit);
    if (!ready) return setSheet(true);
    setSelectedId(null);
    setPicking(true);
  };
  const tap = (x: number, y: number) => {
    if (!ready) return setSheet(true);
    void Haptics.selectionAsync();
    if (picking || !selected) {
      if (!canAddMask(masks)) return Alert.alert(de.editor.masks.limit);
      const id = newMaskId();
      write([...masks, createMask(masks, id, freeName(masks, de.editor.masks.defaultName), { x, y, positive: true })]);
      setSelectedId(id);
      setPicking(false);
      setShowOverlay(true);
    } else {
      update(selected.id, addPrompt(selected, { x, y, positive: !subtract }));
    }
  };
  const remove = (id: string) => {
    write(masks.filter((m) => m.id !== id));
    setSelectedId(null);
  };
  const duplicate = (id: string) => {
    const copyId = newMaskId();
    write(duplicateMask(masks, id, copyId, de.editor.masks.copySuffix));
    setSelectedId(copyId);
  };
  const rename = (m: Mask) =>
    Alert.prompt(de.editor.masks.renameTitle, undefined, [
      { text: de.common.cancel, style: 'cancel' },
      { text: de.common.done, onPress: (t?: string) => t?.trim() && update(m.id, { name: t.trim() }) },
    ], 'plain-text', m.name);

  const onReady = useCallback(() => {
    setSheet(false);
    setPicking(true);
  }, []);

  return {
    masks, selected, selectedId, select: (id: string) => { setSelectedId(id); setPicking(false); }, picking, subtract, setSubtract,
    showOverlay, setShowOverlay, sheet, closeSheet: () => setSheet(false), onReady, status, overlay, ready,
    startNew, tap, remove, duplicate, rename, update, write,
  };
}

export type MaskTool = ReturnType<typeof useMaskTool>;
