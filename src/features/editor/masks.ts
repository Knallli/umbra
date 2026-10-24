import { MAX_MASKS, MAX_PROMPTS, NEUTRAL_MASK, type Mask, type MaskPrompt } from './recipe';

export const newMaskId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Smallest "Maske N" not used yet. */
export function freeName(masks: Mask[], make: (n: number) => string): string {
  const used = new Set(masks.map((m) => m.name));
  let n = masks.length + 1;
  while (used.has(make(n))) n++;
  return make(n);
}

export const createMask = (masks: Mask[], id: string, name: string, first: MaskPrompt): Mask => ({
  id, name, prompts: [first], invert: false, feather: 0, adjust: { ...NEUTRAL_MASK },
});

export const canAddMask = (masks: Mask[]) => masks.length < MAX_MASKS;

/** Appends a tap; the oldest point makes room at the limit (never the first positive one, which anchors the object). */
export function addPrompt(m: Mask, p: MaskPrompt): Mask {
  const prompts = [...m.prompts, p];
  if (prompts.length > MAX_PROMPTS) prompts.splice(1, 1);
  return { ...m, prompts };
}

export const patchMask = (masks: Mask[], id: string, patch: Partial<Mask>): Mask[] =>
  masks.map((m) => (m.id === id ? { ...m, ...patch } : m));

export function duplicateMask(masks: Mask[], id: string, newId: string, suffix: string): Mask[] {
  const i = masks.findIndex((m) => m.id === id);
  if (i < 0 || !canAddMask(masks)) return masks;
  const copy = { ...masks[i], id: newId, name: `${masks[i].name} ${suffix}`, prompts: masks[i].prompts.map((p) => ({ ...p })), adjust: { ...masks[i].adjust } };
  return [...masks.slice(0, i + 1), copy, ...masks.slice(i + 1)];
}

export const adjustIsNeutral = (m: Mask) => Object.values(m.adjust).every((v) => v === 0);
