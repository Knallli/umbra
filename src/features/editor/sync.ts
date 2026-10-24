import { clampRecipe, type Recipe, type SliderKey } from './recipe';

/** What a paste can carry; the order is the order in the paste sheet. Crop, masks and lens blur are never pasted. */
export const SYNC_GROUPS = ['light', 'color', 'effects', 'details', 'curve', 'hsl', 'grading', 'subject'] as const;
export type SyncGroup = (typeof SYNC_GROUPS)[number];

const GROUP_SLIDERS: Partial<Record<SyncGroup, readonly SliderKey[]>> = {
  light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  color: ['temperature', 'tint', 'vibrance', 'saturation'],
  effects: ['texture', 'clarity', 'dehaze', 'vignette', 'grain'],
  details: ['sharpen', 'noise', 'colorNoise'],
};

/** Fields auto meters per photo: with re-metering they keep the user's offset from auto instead of the absolute value. */
const METERED: readonly SliderKey[] = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint'];

/** What the copied edit carries: the edit itself and what auto measured on the same photo (both full recipes). */
export type EditClip = { recipe: Recipe; auto: Recipe };

/**
 * Pastes the selected groups of `source` onto `target`. Metered fields (see METERED) become
 * `targetAuto + (source - sourceAuto)` when `remeter` is set, so a +0.3 EV tweak over auto stays +0.3 EV over this photo's auto.
 * Everything else is copied as is; the result is clamped to the slider ranges.
 */
export function syncRecipe(source: Recipe, sourceAuto: Recipe, target: Recipe, targetAuto: Recipe, groups: readonly SyncGroup[], remeter: boolean): Recipe {
  const out: Recipe = { ...target };
  for (const g of groups) {
    for (const k of GROUP_SLIDERS[g] ?? []) {
      out[k] = remeter && METERED.includes(k) ? targetAuto[k] + (source[k] - sourceAuto[k]) : source[k];
    }
  }
  if (groups.includes('curve')) out.curve = source.curve;
  if (groups.includes('hsl')) out.hsl = source.hsl;
  if (groups.includes('grading')) out.grading = source.grading;
  if (groups.includes('subject')) out.subject = source.subject;
  return clampRecipe(out);
}
