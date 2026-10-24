import * as Engine from 'image-engine';
import { create } from 'zustand';

type Phase = 'unknown' | 'missing' | 'partial' | 'ready' | 'downloading' | 'error';
type Entry = { phase: Phase; bytes: number; total: number; written: number; error?: string };
type Store = {
  models: Record<string, Entry>;
  refresh: (id: string) => Promise<void>;
  download: (id: string) => Promise<boolean>;
  cancel: (id: string) => void;
  remove: (id: string) => Promise<void>;
};

const blank: Entry = { phase: 'unknown', bytes: 0, total: 0, written: 0 };
let subscription: { remove: () => void } | null = null;

export const useModels = create<Store>((set, get) => {
  const put = (id: string, e: Partial<Entry>) => set((s) => ({ models: { ...s.models, [id]: { ...blank, ...s.models[id], ...e } } }));
  return {
    models: {},
    refresh: async (id) => {
      if (get().models[id]?.phase === 'downloading') return;
      try {
        const s = await Engine.modelStatus(id);
        put(id, { phase: s.state, bytes: s.bytes, total: s.total, error: undefined });
      } catch (e) {
        put(id, { phase: 'error', error: String(e) });
      }
    },
    /** Resolves true when the model is ready afterwards (false = cancelled or failed; see `error`). */
    download: async (id) => {
      if (get().models[id]?.phase === 'downloading') return false; // double tap
      subscription ??= Engine.onModelProgress((p) => put(p.id, { phase: 'downloading', written: p.written, total: p.total }));
      put(id, { phase: 'downloading', written: 0, error: undefined });
      try {
        await Engine.downloadModel(id);
        put(id, { phase: 'unknown' }); // refresh() ignores a model that is still 'downloading'
        await get().refresh(id);
        return true;
      } catch (e) {
        const cancelled = String((e as { code?: string })?.code ?? e).includes('CANCELLED');
        put(id, { phase: 'partial', error: cancelled ? undefined : e instanceof Error ? e.message : String(e) });
        if (!cancelled) put(id, { phase: 'error' });
        return false;
      }
    },
    cancel: (id) => void Engine.cancelModelDownload(id),
    remove: async (id) => {
      await Engine.deleteModel(id);
      put(id, { phase: 'missing', bytes: 0, written: 0, error: undefined });
    },
  };
});

export const SAM_ID = 'sam2.1-tiny';
export const DEPTH_ID = 'depth-anything-v2-small';
export const formatMb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;
