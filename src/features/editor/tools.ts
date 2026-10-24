import type { SFSymbol } from 'sf-symbols-typescript';
import {
  HSL_BANDS, NEUTRAL_MASK, NEUTRAL_RECIPE, SLIDER_RANGE, type MaskAdjust, type Recipe, type RecipePatch, type SliderKey, type Subject,
} from './recipe';

export type Tool = 'auto' | 'light' | 'color' | 'effects' | 'details' | 'grading' | 'curve' | 'subject' | 'masks' | 'blur' | 'crop' | 'looks';

/** Workflow order, like a RAW developer: fix exposure first, then color, then finish. */
export const TOOLS: { id: Tool; icon: SFSymbol }[] = [
  { id: 'auto', icon: 'wand.and.stars' },
  { id: 'light', icon: 'sun.max' },
  { id: 'color', icon: 'paintpalette' },
  { id: 'effects', icon: 'sparkles' },
  { id: 'details', icon: 'triangle' },
  { id: 'grading', icon: 'circle.hexagongrid' },
  { id: 'curve', icon: 'chart.xyaxis.line' },
  { id: 'subject', icon: 'person.and.background.dotted' },
  { id: 'masks', icon: 'hand.tap' },
  { id: 'blur', icon: 'camera.aperture' },
  { id: 'crop', icon: 'crop.rotate' },
  { id: 'looks', icon: 'camera.filters' },
];

export const TOOL_SLIDERS = {
  light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  color: ['temperature', 'tint', 'vibrance', 'saturation'],
  effects: ['texture', 'clarity', 'dehaze', 'vignette', 'grain'],
  details: ['sharpen', 'noise', 'colorNoise'],
} as const satisfies Partial<Record<Tool, readonly SliderKey[]>>;

/** Slider rendering parameters derived from `SLIDER_RANGE`. */
export function sliderProps(key: SliderKey) {
  const [min, max] = SLIDER_RANGE[key];
  return key === 'exposure' ? { min, max, step: 0.01, decimals: 2 as const } : { min, max, step: 1, decimals: 0 as const };
}

export const MASK_KEYS = ['exposure', 'contrast', 'clarity', 'saturation', 'temperature'] as const;
export const maskProps = (key: keyof MaskAdjust | 'blur') =>
  key === 'blur' ? { min: 0, max: 100, step: 1, decimals: 0 as const }
  : key === 'exposure' ? { min: -3, max: 3, step: 0.01, decimals: 2 as const }
  : { min: -100, max: 100, step: 1, decimals: 0 as const };

const isIdentity = (curve: Recipe['curve']) => curve.every(([x, y]) => x === y);
const NEUTRAL_SUBJECT: Subject = { fg: NEUTRAL_MASK, bg: { ...NEUTRAL_MASK, blur: 0 } };

/** True if the tool's controls hold a non-neutral value (drives the dot on the tool bar). */
export function toolTouched(tool: Tool, r: Recipe): boolean {
  switch (tool) {
    case 'light': case 'effects': case 'details':
      return TOOL_SLIDERS[tool].some((k) => r[k] !== 0);
    case 'color':
      return TOOL_SLIDERS.color.some((k) => r[k] !== 0) || HSL_BANDS.some((b) => r.hsl[b].h !== 0 || r.hsl[b].s !== 0 || r.hsl[b].l !== 0);
    case 'grading':
      return r.grading.balance !== 0 || (['shadows', 'midtones', 'highlights'] as const).some((w) => r.grading[w].sat !== 0);
    case 'curve':
      return !isIdentity(r.curve);
    case 'subject':
      return r.subject !== null;
    case 'masks':
      return (r.masks?.length ?? 0) > 0;
    case 'blur':
      return (r.lensBlur?.amount ?? 0) > 0;
    case 'crop':
      return r.crop !== null;
    default:
      return false;
  }
}

/** Patch that returns one tool to neutral. */
export function toolReset(tool: Tool): RecipePatch {
  switch (tool) {
    case 'light': case 'effects': case 'details':
      return Object.fromEntries(TOOL_SLIDERS[tool].map((k) => [k, 0]));
    case 'color':
      return { ...Object.fromEntries(TOOL_SLIDERS.color.map((k) => [k, 0])), hsl: NEUTRAL_RECIPE.hsl };
    case 'grading':
      return { grading: NEUTRAL_RECIPE.grading };
    case 'curve':
      return { curve: NEUTRAL_RECIPE.curve };
    case 'subject':
      return { subject: null };
    case 'masks':
      return { masks: [] };
    case 'blur':
      return { lensBlur: null };
    case 'crop':
      return { crop: null };
    default:
      return {};
  }
}

/** Sets one mask value; collapses to `null` when every local adjustment is back at zero, so the recipe stays neutral. */
export function updateSubject(current: Subject | null, side: 'fg' | 'bg', key: string, value: number): Subject | null {
  const base = current ?? NEUTRAL_SUBJECT;
  const next = { ...base, [side]: { ...base[side], [key]: value } } as Subject;
  const zero = [...Object.values(next.fg), ...Object.values(next.bg)].every((v) => v === 0);
  return zero ? null : next;
}
