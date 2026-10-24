import { BUILT_IN_LOOKS, RECOMMENDED_LOOKS, blendRecipes, lookTarget, recipeKey, scaleAuto, sortByScene } from './looks';
import { clampRecipe, isNeutral, mergeRecipe, NEUTRAL_RECIPE } from './recipe';
import { toolReset, toolTouched, TOOLS, updateSubject, type Tool } from './tools';

const photo = mergeRecipe(NEUTRAL_RECIPE, {
  exposure: 0.5, contrast: 20, temperature: 10,
  crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5, angle: 2, aspect: '1:1' },
});

describe('blendRecipes', () => {
  const target = mergeRecipe(photo, {
    exposure: 1.5, contrast: -40, curve: [[0, 0], [0.5, 0.4], [1, 1]],
    grading: { shadows: { hue: 200, sat: 40 }, midtones: { hue: 0, sat: 0 }, highlights: { hue: 0, sat: 0 }, balance: 20 },
    subject: { fg: { exposure: 1, contrast: 0, clarity: 0, saturation: 0, temperature: 0 }, bg: { exposure: 0, contrast: 0, clarity: 0, saturation: 0, temperature: 0, blur: 50 } },
  });

  it('is identity at 0 and the target at 1, and keeps the crop', () => {
    expect(recipeKey(blendRecipes(photo, target, 0))).toBe(recipeKey(photo));
    expect(recipeKey(blendRecipes(photo, target, 1))).toBe(recipeKey(target));
    expect(blendRecipes(photo, { ...target, crop: null }, 0.5).crop).toEqual(photo.crop);
  });

  it('mixes linearly and blends curve, grading and subject', () => {
    const half = blendRecipes(photo, target, 0.5);
    expect(half.exposure).toBeCloseTo(1);
    expect(half.contrast).toBeCloseTo(-10);
    expect(half.curve.find((p) => p[0] === 0.5)?.[1]).toBeCloseTo(0.45);
    expect(half.grading.shadows.hue).toBeCloseTo(200);
    expect(half.grading.shadows.sat).toBeCloseTo(20);
    expect(half.subject?.bg.blur).toBeCloseTo(25);
  });

  it('returns no subject when both sides have none', () => {
    expect(blendRecipes(photo, photo, 0.5).subject).toBeNull();
  });
});

describe('blendCurve', () => {
  it('thins the union of both curves to at most 6 inner points, keeping the sharpest ones', () => {
    const a = mergeRecipe(photo, { curve: [[0.1, 0.2], [0.3, 0.2], [0.5, 0.5], [0.7, 0.5]] });
    const b = mergeRecipe(photo, { curve: [[0.2, 0.1], [0.4, 0.6], [0.6, 0.6], [0.8, 0.9]] });
    const curve = blendRecipes(a, b, 0.5).curve;
    expect(curve.length).toBe(8);
    expect(curve[0]).toEqual([0, 0]);
    expect(curve.at(-1)).toEqual([1, 1]);
  });
});

describe('scaleAuto', () => {
  const patch = { exposure: 1, shadows: 40, contrast: -20 };
  it('scales the auto patch from the pre-auto recipe (0 = untouched, 1 = auto) and clamps', () => {
    expect(scaleAuto(photo, patch, 0).exposure).toBe(0.5);
    expect(scaleAuto(photo, patch, 0.5).exposure).toBeCloseTo(0.75);
    expect(scaleAuto(photo, patch, 1).exposure).toBeCloseTo(1);
    expect(scaleAuto(photo, patch, 1.5).exposure).toBeCloseTo(1.25);
    expect(scaleAuto(photo, patch, 1.5).contrast).toBeCloseTo(-40);
    expect(scaleAuto(photo, { exposure: 3 }, 1.5).exposure).toBe(3);
  });
});

describe('looks', () => {
  it('every built-in look is in range, non-neutral and renderable as given', () => {
    for (const look of BUILT_IN_LOOKS) {
      const t = lookTarget(NEUTRAL_RECIPE, look);
      expect(isNeutral(t)).toBe(false);
      expect(recipeKey(t)).toBe(recipeKey(clampRecipe(t)));
      expect(t.curve[0]).toEqual([0, 0]);
    }
  });

  it('clears the previous look, keeps exposure and crop, and offsets white balance', () => {
    const styled = mergeRecipe(photo, { clarity: 50, vignette: -30, grain: 40, saturation: 20 });
    const warm = lookTarget(styled, BUILT_IN_LOOKS.find((l) => l.id === 'warm')!);
    expect(warm.exposure).toBe(0.5);
    expect(warm.clarity).toBe(0);
    expect(warm.vignette).toBe(0);
    expect(warm.grain).toBe(0);
    expect(warm.temperature).toBe(32);
    expect(warm.crop).toEqual(photo.crop);
  });
});

describe('tools', () => {
  it('a touched tool is neutral after its reset, and untouched on neutral', () => {
    const messy = mergeRecipe(NEUTRAL_RECIPE, {
      exposure: 1, vibrance: 10, clarity: 5, sharpen: 30, curve: [[0, 0], [0.5, 0.7], [1, 1]],
      hsl: { red: { h: 5, s: 0, l: 0 } },
      grading: { shadows: { hue: 10, sat: 10 }, midtones: { hue: 0, sat: 0 }, highlights: { hue: 0, sat: 0 }, balance: 0 },
      subject: updateSubject(null, 'bg', 'blur', 30),
      masks: [{ id: 'a', name: 'A', prompts: [{ x: 0.5, y: 0.5, positive: true }], invert: false, feather: 0, adjust: { exposure: 1, contrast: 0, clarity: 0, saturation: 0, temperature: 0 } }],
      lensBlur: { amount: 40, range: 50, focus: null },
      crop: { x: 0, y: 0, w: 0.5, h: 0.5, angle: 0, aspect: 'free' },
    });
    for (const { id } of TOOLS as { id: Tool }[]) {
      expect(toolTouched(id, NEUTRAL_RECIPE)).toBe(false);
      if (id === 'auto' || id === 'looks') continue;
      expect(toolTouched(id, messy)).toBe(true);
      expect(toolTouched(id, mergeRecipe(messy, toolReset(id)))).toBe(false);
    }
  });

  it('updateSubject collapses to null when everything is back at zero', () => {
    const s = updateSubject(null, 'fg', 'exposure', 0.5);
    expect(s?.fg.exposure).toBe(0.5);
    expect(updateSubject(s, 'fg', 'exposure', 0)).toBeNull();
  });
});

describe('sortByScene', () => {
  const items = [{ id: 'none' }, ...BUILT_IN_LOOKS.map((l) => ({ id: l.id })), { id: 'preset:1' }];
  it('puts Original first, then the scene looks in order, then the rest', () => {
    const ids = sortByScene(items, 'sunset').map((i) => i.id);
    expect(ids.slice(0, 4)).toEqual(['none', 'warm', 'vivid', 'film']);
    expect(ids).toHaveLength(items.length);
    expect(new Set(ids).size).toBe(items.length);
    expect(ids.at(-1)).toBe('preset:1');
  });
  it('keeps the order for general and unknown scenes', () => {
    expect(sortByScene(items, 'general')).toEqual(items);
    expect(sortByScene(items, null)).toEqual(items);
  });
  it('only recommends existing built-in looks', () => {
    const ids = new Set(BUILT_IN_LOOKS.map((l) => l.id));
    for (const rec of Object.values(RECOMMENDED_LOOKS)) rec.forEach((id) => expect(ids.has(id)).toBe(true));
  });
});
