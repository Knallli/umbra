import * as Engine from 'image-engine';
import { useEffect, useRef, useState } from 'react';
import { BUILT_IN_LOOKS, lookTarget, presetTarget, recipeKey, sortByScene } from '@/features/editor/looks';
import type { Recipe } from '@/features/editor/recipe';
import { listPresets, type Preset } from '@/features/library/repo';
import de from '@/i18n/de';
import { removeFile } from '@/lib/fs';

export type LookItem = { id: string; name: string; saved?: boolean; target: (base: Recipe) => Recipe };

const THUMB = { maxDimension: 240, format: 'jpeg', quality: 0.7 } as const;

/**
 * Look list (original, built-ins, saved presets) with a live thumbnail of this photo per look.
 * Thumbnails render one after another once `enabled`, against the recipe at that moment. They go stale when the base recipe
 * (minus the fields a look owns) changes, and are then re-rendered the next time the tool is opened.
 */
export function useLooks(srcUri: string, enabled: boolean, base: Recipe, scene: Engine.Scene | null) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [rev, setRev] = useState(0);
  const thumbBase = useRef<Recipe | null>(null); // the recipe the thumbnails were rendered against
  const thumbKey = useRef('');
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const files = useRef(new Map<string, string>());

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void listPresets().then((p) => alive && setPresets(p));
    return () => {
      alive = false;
    };
  }, [enabled, rev]);

  const items: LookItem[] = sortByScene<LookItem>([
    { id: 'none', name: de.editor.looks.none, target: (b) => b },
    ...BUILT_IN_LOOKS.map((l) => ({ id: l.id, name: de.editor.looks.items[l.id as keyof typeof de.editor.looks.items], target: (b: Recipe) => lookTarget(b, l) })),
    ...presets.map((p) => ({ id: `preset:${p.id}`, name: p.name, saved: true, target: (b: Recipe) => presetTarget(b, p.recipe) })),
  ], scene);

  // What the thumbnails depend on: the photo's recipe without the fields looks overwrite anyway.
  const baseKey = recipeKey(lookTarget(base, { id: '', patch: {} }));
  // Checked when the tool opens only, so applying a look (which may shift exposure/white balance) does not reshuffle the strip.
  useEffect(() => {
    if (!enabled || thumbKey.current === baseKey) return;
    if (thumbKey.current) {
      files.current.forEach((uri) => removeFile(uri));
      files.current.clear();
      setThumbs({});
    }
    thumbKey.current = baseKey;
    thumbBase.current = base;
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps -- see above

  const itemsKey = items.map((i) => i.id).join();
  useEffect(() => {
    if (!enabled) return;
    thumbBase.current ??= base;
    const against = thumbBase.current;
    let alive = true;
    void (async () => {
      for (const it of items) {
        if (!alive) return;
        if (files.current.has(it.id)) continue;
        try {
          const uri = await Engine.render(srcUri, it.target(against), THUMB);
          if (!alive) return removeFile(uri);
          files.current.set(it.id, uri);
          setThumbs((t) => ({ ...t, [it.id]: uri }));
        } catch {
          // a missing thumbnail only costs the preview, the look itself still works
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [enabled, itemsKey, srcUri]); // eslint-disable-line react-hooks/exhaustive-deps -- `base` is read when the tool opens

  useEffect(() => {
    const cache = files.current;
    return () => cache.forEach((uri) => removeFile(uri));
  }, []);

  return { items, thumbs, reload: () => setRev((r) => r + 1) };
}
