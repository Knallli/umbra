import type { Scene } from 'image-engine';
import {
  applyPreset, clampRecipe, HSL_BANDS, mergeRecipe, NEUTRAL_MASK, NEUTRAL_RECIPE, SLIDER_KEYS,
  type CurvePoint, type GradeWheel, type MaskAdjust, type Recipe, type RecipePatch, type Subject,
} from './recipe';

/** Key-order independent identity of a recipe, to tell whether it still equals what a look/auto step produced. */
export const recipeKey = (r: Recipe) =>
  JSON.stringify(clampRecipe(r), (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function curveY(curve: CurvePoint[], x: number): number {
  const i = curve.findIndex((p) => p[0] >= x);
  if (i <= 0) return curve[Math.max(i, 0)][1];
  const [x0, y0] = curve[i - 1];
  const [x1, y1] = curve[i];
  return x1 === x0 ? y1 : lerp(y0, y1, (x - x0) / (x1 - x0));
}

const MAX_INNER = 6; // = clampCurve's limit

function blendCurve(a: CurvePoint[], b: CurvePoint[], t: number): CurvePoint[] {
  const xs = [...new Set([...a, ...b].map((p) => p[0]))].sort((p, q) => p - q);
  const pts = xs.map((x) => [x, lerp(curveY(a, x), curveY(b, x), t)] as CurvePoint);
  // Thin to the valid size (6 inner points) by repeatedly dropping the point closest to the line between its neighbours.
  const dev = (i: number) => {
    const [p0, p1] = [pts[i - 1], pts[i + 1]];
    return Math.abs(lerp(p0[1], p1[1], (pts[i][0] - p0[0]) / (p1[0] - p0[0])) - pts[i][1]);
  };
  while (pts.length > 2) {
    let min = 1;
    for (let i = 2; i < pts.length - 1; i++) if (dev(i) < dev(min)) min = i;
    if (dev(min) > 1e-4 && pts.length - 2 <= MAX_INNER) break;
    pts.splice(min, 1);
  }
  return pts;
}

// Colors blend as vectors (hue/sat are polar), so 0 -> 40deg fades in at 40deg instead of sweeping through the wheel.
function blendWheel(a: GradeWheel, b: GradeWheel, t: number): GradeWheel {
  const vec = (w: GradeWheel) => [w.sat * Math.cos((w.hue * Math.PI) / 180), w.sat * Math.sin((w.hue * Math.PI) / 180)];
  const [ax, ay] = vec(a);
  const [bx, by] = vec(b);
  const [x, y] = [lerp(ax, bx, t), lerp(ay, by, t)];
  const sat = Math.hypot(x, y);
  const round = (v: number) => Math.round(v * 1e4) / 1e4; // keeps t = 1 equal to the target despite trig noise
  return { hue: sat < 1e-6 ? 0 : round((((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360), sat: round(sat) };
}

const blendMask = <M extends MaskAdjust>(a: M, b: M, t: number): M =>
  Object.fromEntries(Object.keys(a).map((k) => [k, lerp(a[k as keyof M] as number, b[k as keyof M] as number, t)])) as M;

function blendSubject(a: Subject | null, b: Subject | null, t: number): Subject | null {
  if (!a && !b) return null;
  const zero: Subject = { fg: NEUTRAL_MASK, bg: { ...NEUTRAL_MASK, blur: 0 } };
  const [x, y] = [a ?? zero, b ?? zero];
  const out = { fg: blendMask(x.fg, y.fg, t), bg: blendMask(x.bg, y.bg, t) };
  return Object.values(out.fg).concat(Object.values(out.bg)).every((v) => Math.abs(v) < 1e-6) ? null : out;
}

/**
 * Linear mix from `a` (t = 0) to `b` (t = 1); t may exceed 1 to exaggerate (the result is clamped to the valid ranges).
 * The crop always stays `a`'s.
 */
export function blendRecipes(a: Recipe, b: Recipe, t: number): Recipe {
  const out: Recipe = { ...a };
  for (const k of SLIDER_KEYS) out[k] = lerp(a[k], b[k], t);
  out.curve = blendCurve(a.curve, b.curve, t);
  out.hsl = Object.fromEntries(
    HSL_BANDS.map((band) => [band, { h: lerp(a.hsl[band].h, b.hsl[band].h, t), s: lerp(a.hsl[band].s, b.hsl[band].s, t), l: lerp(a.hsl[band].l, b.hsl[band].l, t) }]),
  ) as Recipe['hsl'];
  out.grading = {
    shadows: blendWheel(a.grading.shadows, b.grading.shadows, t),
    midtones: blendWheel(a.grading.midtones, b.grading.midtones, t),
    highlights: blendWheel(a.grading.highlights, b.grading.highlights, t),
    balance: lerp(a.grading.balance, b.grading.balance, t),
  };
  out.subject = blendSubject(a.subject, b.subject, t);
  return clampRecipe(out);
}

/** The auto patch applied on top of `base`, scaled: 0 = base, 1 = full auto, 1.5 = exaggerated. */
export const scaleAuto = (base: Recipe, patch: RecipePatch, strength: number): Recipe =>
  blendRecipes(base, mergeRecipe(base, patch), strength);

export type Look = { id: string; patch: RecipePatch };

/** Fields a look owns: applying a look first clears these, so looks never stack. Exposure and white balance stay the photo's. */
const LOOK_FIELDS = ['contrast', 'highlights', 'shadows', 'whites', 'blacks', 'texture', 'clarity', 'dehaze', 'vibrance', 'saturation', 'vignette', 'grain'] as const;
/** Look values for these are offsets from the photo's own values (a "warm" look warms what is there). */
const ADDITIVE = ['exposure', 'temperature', 'tint'] as const;

export function lookTarget(base: Recipe, look: Look): Recipe {
  const cleared = mergeRecipe(base, {
    ...Object.fromEntries(LOOK_FIELDS.map((k) => [k, 0])),
    curve: NEUTRAL_RECIPE.curve,
    hsl: NEUTRAL_RECIPE.hsl,
    grading: NEUTRAL_RECIPE.grading,
  });
  const offsets = Object.fromEntries(ADDITIVE.filter((k) => look.patch[k] !== undefined).map((k) => [k, base[k] + (look.patch[k] ?? 0)]));
  return mergeRecipe(cleared, { ...look.patch, ...offsets });
}

/** A saved preset replaces everything but the crop. */
export const presetTarget = applyPreset;

const wheel = (hue: number, sat: number): GradeWheel => ({ hue, sat });
const grading = (shadows: GradeWheel, highlights: GradeWheel, balance = 0): Recipe['grading'] => ({
  shadows, midtones: wheel(0, 0), highlights, balance,
});
const SOFT_S: CurvePoint[] = [[0, 0], [0.25, 0.22], [0.75, 0.79], [1, 1]];
const STRONG_S: CurvePoint[] = [[0, 0], [0.25, 0.18], [0.75, 0.83], [1, 1]];

/** Tasteful starting points; names in `de.editor.looks.items`. */
export const BUILT_IN_LOOKS: Look[] = [
  { id: 'natural', patch: { contrast: 8, highlights: -15, shadows: 15, vibrance: 12, clarity: 8, texture: 6 } },
  { id: 'vivid', patch: { contrast: 15, highlights: -10, shadows: 10, vibrance: 35, saturation: 8, clarity: 12, dehaze: 8 } },
  { id: 'brilliant', patch: { contrast: 22, highlights: -30, shadows: 25, whites: 15, blacks: -10, vibrance: 25, saturation: 4, clarity: 18, texture: 10, dehaze: 10 } },
  { id: 'matte', patch: { contrast: -10, highlights: -20, blacks: 40, saturation: -10, vibrance: 8, grading: grading(wheel(215, 8), wheel(40, 6)) } },
  { id: 'warm', patch: { temperature: 22, tint: 4, contrast: 6, vibrance: 10, grading: grading(wheel(25, 10), wheel(40, 18)) } },
  { id: 'cool', patch: { temperature: -22, tint: -3, contrast: 6, saturation: -6, grading: grading(wheel(215, 22), wheel(200, 8)) } },
  {
    id: 'film',
    patch: {
      contrast: 10, highlights: -18, blacks: 25, whites: -8, saturation: -12, grain: 28, vignette: -18, curve: SOFT_S,
      hsl: { green: { h: 0, s: -20, l: 0 } },
      grading: grading(wheel(190, 18), wheel(38, 22), -10),
    },
  },
  {
    id: 'portrait',
    patch: {
      texture: -12, clarity: -8, vibrance: 8, saturation: -4, highlights: -15, shadows: 10, vignette: -10,
      hsl: { red: { h: 0, s: -6, l: 0 }, orange: { h: 0, s: -5, l: 10 } },
    },
  },
  { id: 'bw', patch: { saturation: -100, contrast: 12, clarity: 12, highlights: -15, shadows: 12, curve: SOFT_S } },
  { id: 'bwContrast', patch: { saturation: -100, contrast: 30, clarity: 25, blacks: -25, whites: 15, highlights: -20, dehaze: 10, grain: 18, vignette: -20, curve: STRONG_S } },
];

/** Built-in looks that suit a detected scene, best first (ADR 0013). */
export const RECOMMENDED_LOOKS: Record<Scene, string[]> = {
  portrait: ['portrait', 'natural', 'warm'],
  landscape: ['vivid', 'brilliant', 'natural'],
  night: ['cool', 'film', 'bwContrast'],
  snow: ['cool', 'natural', 'brilliant'],
  sunset: ['warm', 'vivid', 'film'],
  food: ['vivid', 'warm', 'natural'],
  architecture: ['brilliant', 'bwContrast', 'natural'],
  general: [],
};

/** "Original" stays first, then the recommended looks for the scene in their order, then the rest unchanged. */
export function sortByScene<T extends { id: string }>(items: T[], scene: Scene | null | undefined): T[] {
  const rec = RECOMMENDED_LOOKS[scene ?? 'general'];
  const picked = rec.flatMap((id) => items.filter((i) => i.id === id));
  return [...items.filter((i) => i.id === 'none'), ...picked, ...items.filter((i) => i.id !== 'none' && !rec.includes(i.id))];
}
