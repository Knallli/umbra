export type HslBand = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';
export type CurvePoint = [x: number, y: number]; // both 0..1, sorted by x, always includes [0,0] and [1,1]
export type Aspect = 'free' | 'original' | '1:1' | '4:5' | '3:2' | '16:9';
export type Crop = { x: number; y: number; w: number; h: number; angle: number; aspect: Aspect };
export type GradeWheel = { hue: number; sat: number }; // hue 0..360, sat 0..100
export type Grading = { shadows: GradeWheel; midtones: GradeWheel; highlights: GradeWheel; balance: number };
export type MaskAdjust = { exposure: number; contrast: number; clarity: number; saturation: number; temperature: number };
/** Local adjustments on the detected subject (fg) and everything else (bg). */
export type Subject = { fg: MaskAdjust; bg: MaskAdjust & { blur: number } };
export type MaskPrompt = { x: number; y: number; positive: boolean }; // normalized, top-left, relative to the uncropped image
/** A tap-to-select mask (SAM prompts) with its own adjustments. */
export type Mask = { id: string; name: string; prompts: MaskPrompt[]; invert: boolean; feather: number; adjust: MaskAdjust };
/** Depth-based lens blur (ADR 0011). `focus` is a normalized tap point (top-left, uncropped image); null = auto. */
export type LensBlur = { amount: number; range: number; focus: { x: number; y: number } | null };
export const MAX_MASKS = 8;
export const MAX_PROMPTS = 12;

export type Recipe = {
  version: 2;
  exposure: number; // EV, -3..3
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  texture: number;
  clarity: number;
  dehaze: number;
  temperature: number;
  tint: number;
  vibrance: number;
  saturation: number;
  sharpen: number; // 0..100, added on top of the decoder default
  noise: number; // 0..100 luminance noise reduction
  colorNoise: number; // 0..100
  vignette: number; // -100 (dark) .. 100 (light), post-crop
  grain: number; // 0..100
  curve: CurvePoint[]; // master RGB curve, 2..8 points
  hsl: Record<HslBand, { h: number; s: number; l: number }>;
  grading: Grading;
  subject: Subject | null;
  masks?: Mask[]; // absent in stored recipes from before tap-to-select masks = none
  lensBlur?: LensBlur | null; // amount 0..100, range 0..100; absent in stored recipes from before it = none
  crop: Crop | null;
};

export const HSL_BANDS: HslBand[] = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
const ASPECTS: Aspect[] = ['free', 'original', '1:1', '4:5', '3:2', '16:9'];

/** Every plain numeric slider with its range. All are neutral at 0. */
export const SLIDER_RANGE = {
  exposure: [-3, 3], contrast: [-100, 100], highlights: [-100, 100], shadows: [-100, 100], whites: [-100, 100], blacks: [-100, 100],
  texture: [-100, 100], clarity: [-100, 100], dehaze: [-100, 100],
  temperature: [-100, 100], tint: [-100, 100], vibrance: [-100, 100], saturation: [-100, 100],
  sharpen: [0, 100], noise: [0, 100], colorNoise: [0, 100], vignette: [-100, 100], grain: [0, 100],
} as const satisfies Record<string, readonly [number, number]>;
export type SliderKey = keyof typeof SLIDER_RANGE;
export const SLIDER_KEYS = Object.keys(SLIDER_RANGE) as SliderKey[];

const MASK_KEYS = ['exposure', 'contrast', 'clarity', 'saturation', 'temperature'] as const;
const zeroBand = () => ({ h: 0, s: 0, l: 0 });
const zeroWheel = (): GradeWheel => ({ hue: 0, sat: 0 });
export const NEUTRAL_MASK: MaskAdjust = { exposure: 0, contrast: 0, clarity: 0, saturation: 0, temperature: 0 };

export const NEUTRAL_RECIPE: Recipe = {
  version: 2,
  ...(Object.fromEntries(SLIDER_KEYS.map((k) => [k, 0])) as Record<SliderKey, number>),
  curve: [[0, 0], [1, 1]],
  hsl: Object.fromEntries(HSL_BANDS.map((b) => [b, zeroBand()])) as Recipe['hsl'],
  grading: { shadows: zeroWheel(), midtones: zeroWheel(), highlights: zeroWheel(), balance: 0 },
  subject: null,
  masks: [],
  crop: null,
};

const clamp = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0;

function clampCurve(curve: unknown): CurvePoint[] {
  const inner = (Array.isArray(curve) ? curve : [])
    .filter((p): p is CurvePoint => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map(([x, y]): CurvePoint => [clamp(x, 0, 1), clamp(y, 0, 1)])
    .filter(([x]) => x > 0 && x < 1)
    .sort((a, b) => a[0] - b[0])
    .filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0])
    .slice(0, 6);
  return [[0, 0], ...inner, [1, 1]];
}

const clampWheel = (w: Partial<GradeWheel> | undefined): GradeWheel => ({ hue: clamp(w?.hue, 0, 360), sat: clamp(w?.sat, 0, 100) });

function clampMask(m: Partial<MaskAdjust> | undefined): MaskAdjust {
  const out = { ...NEUTRAL_MASK };
  for (const k of MASK_KEYS) out[k] = clamp(m?.[k], k === 'exposure' ? -3 : -100, k === 'exposure' ? 3 : 100);
  return out;
}

function clampMasks(masks: unknown): Mask[] {
  if (!Array.isArray(masks)) return [];
  const seen = new Set<string>();
  const out: Mask[] = [];
  for (const m of masks as Partial<Mask>[]) {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id || seen.has(m.id)) continue;
    const prompts = (Array.isArray(m.prompts) ? m.prompts : [])
      .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
      .slice(0, MAX_PROMPTS)
      .map((p) => ({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1), positive: p.positive !== false }));
    if (!prompts.some((p) => p.positive)) continue; // a mask needs at least one positive point
    seen.add(m.id);
    out.push({
      id: m.id, name: typeof m.name === 'string' ? m.name : '', prompts, invert: m.invert === true,
      feather: clamp(m.feather, 0, 100), adjust: clampMask(m.adjust),
    });
    if (out.length === MAX_MASKS) break;
  }
  return out;
}

function clampLensBlur(v: unknown): LensBlur | null {
  const l = v as Partial<LensBlur> | null;
  if (!l || typeof l !== 'object') return null;
  const f = l.focus;
  return {
    amount: clamp(l.amount, 0, 100), range: clamp(l.range ?? 50, 0, 100),
    focus: f && Number.isFinite(f.x) && Number.isFinite(f.y) ? { x: clamp(f.x, 0, 1), y: clamp(f.y, 0, 1) } : null,
  };
}

/** Also upgrades stored version-1 recipes: missing fields become neutral. */
export function clampRecipe(r: Recipe): Recipe {
  const hsl = {} as Recipe['hsl'];
  for (const b of HSL_BANDS) {
    const v = r.hsl?.[b];
    hsl[b] = { h: clamp(v?.h, -100, 100), s: clamp(v?.s, -100, 100), l: clamp(v?.l, -100, 100) };
  }
  const c = r.crop;
  const cw = clamp(c?.w, 0.01, 1), ch = clamp(c?.h, 0.01, 1);
  const g = r.grading;
  const s = r.subject;
  return {
    ...r,
    version: 2,
    ...(Object.fromEntries(SLIDER_KEYS.map((k) => [k, clamp(r[k], SLIDER_RANGE[k][0], SLIDER_RANGE[k][1])])) as Record<SliderKey, number>),
    curve: clampCurve(r.curve),
    hsl,
    grading: {
      shadows: clampWheel(g?.shadows), midtones: clampWheel(g?.midtones), highlights: clampWheel(g?.highlights),
      balance: clamp(g?.balance, -100, 100),
    },
    subject: s ? { fg: clampMask(s.fg), bg: { ...clampMask(s.bg), blur: clamp(s.bg?.blur, 0, 100) } } : null,
    masks: clampMasks(r.masks),
    ...(r.lensBlur !== undefined && { lensBlur: clampLensBlur(r.lensBlur) }),
    crop: c && {
      x: clamp(c.x, 0, 1 - cw), y: clamp(c.y, 0, 1 - ch), w: cw, h: ch,
      angle: clamp(c.angle, -45, 45),
      aspect: ASPECTS.includes(c.aspect) ? c.aspect : 'free',
    },
  };
}

export type RecipePatch = Partial<Omit<Recipe, 'hsl'>> & { hsl?: Partial<Recipe['hsl']> };

/** Undefined fields in `partial` are ignored, so engine output like autoEnhance can be passed straight in. */
export function mergeRecipe(base: Recipe, partial: RecipePatch): Recipe {
  const defined = Object.fromEntries(Object.entries(partial).filter(([, v]) => v !== undefined));
  return clampRecipe({ ...base, ...defined, hsl: { ...base.hsl, ...partial.hsl } });
}

export function isNeutral(r: Recipe): boolean {
  const c = clampRecipe(r);
  return (
    r.crop === null &&
    SLIDER_KEYS.every((k) => c[k] === 0) &&
    c.curve.every(([x, y]) => x === y) &&
    HSL_BANDS.every((b) => c.hsl[b].h === 0 && c.hsl[b].s === 0 && c.hsl[b].l === 0) &&
    (['shadows', 'midtones', 'highlights'] as const).every((w) => c.grading[w].sat === 0) &&
    c.subject === null &&
    c.masks!.length === 0 &&
    !(c.lensBlur && c.lensBlur.amount > 0)
  );
}

/** A preset carries everything except the crop, the masks and the lens blur, which are specific to the photo. */
export const applyPreset = (recipe: Recipe, preset: Recipe): Recipe => ({
  ...mergeRecipe(NEUTRAL_RECIPE, preset),
  crop: recipe.crop,
  masks: recipe.masks ?? [],
  lensBlur: recipe.lensBlur,
});
