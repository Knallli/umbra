export type HslBand = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';
export type CurvePoint = [x: number, y: number]; // both 0..1, sorted by x, always includes [0,0] and [1,1]
export type Aspect = 'free' | 'original' | '1:1' | '4:5' | '3:2' | '16:9';
export type Crop = { x: number; y: number; w: number; h: number; angle: number; aspect: Aspect };

export type Recipe = {
  version: 1;
  exposure: number; // EV, -3..3
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
  vibrance: number;
  saturation: number;
  curve: CurvePoint[]; // master RGB curve, 2..8 points
  hsl: Record<HslBand, { h: number; s: number; l: number }>;
  crop: Crop | null;
};

export const HSL_BANDS: HslBand[] = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
const ASPECTS: Aspect[] = ['free', 'original', '1:1', '4:5', '3:2', '16:9'];

export type SliderKey = 'exposure' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'temperature' | 'tint' | 'vibrance' | 'saturation';
export const SLIDER_KEYS: SliderKey[] = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation'];

const zeroBand = () => ({ h: 0, s: 0, l: 0 });

export const NEUTRAL_RECIPE: Recipe = {
  version: 1,
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  temperature: 0, tint: 0, vibrance: 0, saturation: 0,
  curve: [[0, 0], [1, 1]],
  hsl: Object.fromEntries(HSL_BANDS.map((b) => [b, zeroBand()])) as Recipe['hsl'],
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

export function clampRecipe(r: Recipe): Recipe {
  const hsl = {} as Recipe['hsl'];
  for (const b of HSL_BANDS) {
    const v = r.hsl?.[b];
    hsl[b] = { h: clamp(v?.h, -100, 100), s: clamp(v?.s, -100, 100), l: clamp(v?.l, -100, 100) };
  }
  const c = r.crop;
  return {
    ...r,
    version: 1,
    exposure: clamp(r.exposure, -3, 3),
    ...Object.fromEntries(SLIDER_KEYS.filter((k) => k !== 'exposure').map((k) => [k, clamp(r[k], -100, 100)])),
    curve: clampCurve(r.curve),
    hsl,
    crop: c && {
      x: clamp(c.x, 0, 1), y: clamp(c.y, 0, 1), w: clamp(c.w, 0, 1), h: clamp(c.h, 0, 1),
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
    HSL_BANDS.every((b) => c.hsl[b].h === 0 && c.hsl[b].s === 0 && c.hsl[b].l === 0)
  );
}

/** A preset carries everything except the crop, which stays with the photo. */
export const applyPreset = (recipe: Recipe, preset: Recipe): Recipe => ({
  ...mergeRecipe(NEUTRAL_RECIPE, preset),
  crop: recipe.crop,
});
