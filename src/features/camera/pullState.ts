import { create } from 'zustand';

export type PullState = { phase: 'idle' | 'connecting' | 'previews' | 'originals'; done: number; total: number; name: string; error: string | null };
export const IDLE: PullState = { phase: 'idle', done: 0, total: 0, name: '', error: null };
export const useAutoPull = create<PullState>(() => IDLE);

// Kept apart from autopull.ts so originals.ts can preempt a pass without importing it (autopull imports originals).
let current: { controller: AbortController; done: Promise<void> } | null = null;
export const currentPass = () => current;
export const setCurrentPass = (c: typeof current) => void (current = c);

export const cancelAutoPull = () => current?.controller.abort();

/** Aborts a running automatic pass and waits until it has let go of the camera. */
export async function stopAutoPull() {
  const c = current;
  c?.controller.abort();
  await c?.done.catch(() => undefined);
}
