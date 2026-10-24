import { historyReducer, initHistory, MAX_HISTORY, type History, type HistoryAction } from './history';
import { applyPreset, clampRecipe, isNeutral, mergeRecipe, NEUTRAL_RECIPE } from './recipe';

describe('recipe', () => {
  it('neutral is neutral, any change is not', () => {
    expect(isNeutral(NEUTRAL_RECIPE)).toBe(true);
    expect(isNeutral(mergeRecipe(NEUTRAL_RECIPE, { exposure: 0.1 }))).toBe(false);
    expect(isNeutral(mergeRecipe(NEUTRAL_RECIPE, { hsl: { red: { h: 0, s: 5, l: 0 } } }))).toBe(false);
  });

  it('clamps ranges and ignores undefined/garbage', () => {
    const r = mergeRecipe(NEUTRAL_RECIPE, { exposure: 9, contrast: -500, tint: undefined, vibrance: NaN });
    expect(r.exposure).toBe(3);
    expect(r.contrast).toBe(-100);
    expect(r.tint).toBe(0);
    expect(r.vibrance).toBe(0);
  });

  it('keeps curve endpoints, sorts, dedupes and caps at 8 points', () => {
    const curve = clampRecipe({
      ...NEUTRAL_RECIPE,
      curve: [[0.9, 2], [0.3, 0.2], [0.3, 0.5], [0.5, 0.5], [0.1, 0.1], [0.2, 0.2], [0.4, 0.4], [0.6, 0.6], [0.7, 0.7], [0.8, 0.8]],
    }).curve;
    expect(curve[0]).toEqual([0, 0]);
    expect(curve.at(-1)).toEqual([1, 1]);
    expect(curve.length).toBe(8);
    expect(curve.map((p) => p[0])).toEqual([...curve.map((p) => p[0])].sort((a, b) => a - b));
    expect(clampRecipe({ ...NEUTRAL_RECIPE, curve: [] }).curve).toEqual([[0, 0], [1, 1]]);
  });

  it('clamps crop fields', () => {
    const r = mergeRecipe(NEUTRAL_RECIPE, { crop: { x: -1, y: 0.1, w: 2, h: 0.5, angle: 90, aspect: 'bogus' as never } });
    expect(r.crop).toEqual({ x: 0, y: 0.1, w: 1, h: 0.5, angle: 45, aspect: 'free' });
  });

  it('keeps the crop inside the frame and at least 1 %', () => {
    const r = mergeRecipe(NEUTRAL_RECIPE, { crop: { x: 0.9, y: 1, w: 0.5, h: 0, angle: 0, aspect: 'free' } });
    expect(r.crop).toEqual({ x: 0.5, y: 0.99, w: 0.5, h: 0.01, angle: 0, aspect: 'free' });
  });

  it('clamps masks: bounds, max 8, duplicate ids, no positive point; old recipes have none', () => {
    const mk = (id: string, over: object = {}) => ({
      id, name: 'M', prompts: [{ x: 2, y: -1, positive: true }], invert: false, feather: 500,
      adjust: { exposure: 9, contrast: 0, clarity: 0, saturation: 0, temperature: 0 }, ...over,
    });
    const ids = Array.from({ length: 12 }, (_, i) => `m${i}`);
    const r = clampRecipe({
      ...NEUTRAL_RECIPE,
      masks: [...ids.map((id) => mk(id)), mk('m0'), mk('neg', { prompts: [{ x: 0.5, y: 0.5, positive: false }] })],
    });
    expect(r.masks).toHaveLength(8);
    expect(r.masks![0]).toMatchObject({ prompts: [{ x: 1, y: 0, positive: true }], feather: 100, adjust: { exposure: 3 } });
    expect(clampRecipe({ ...NEUTRAL_RECIPE, masks: [mk('a'), mk('a')] }).masks).toHaveLength(1);
    expect(clampRecipe({ ...NEUTRAL_RECIPE, masks: [mk('n', { prompts: [{ x: 0.5, y: 0.5, positive: false }] })] }).masks).toEqual([]);
    const { masks: _m, ...stored } = NEUTRAL_RECIPE;
    expect(clampRecipe(stored as typeof NEUTRAL_RECIPE).masks).toEqual([]);
    expect(isNeutral(mergeRecipe(NEUTRAL_RECIPE, { masks: [mk('a')] }))).toBe(false);
  });

  it('preset keeps the photo masks', () => {
    const mask = { id: 'a', name: 'A', prompts: [{ x: 0.5, y: 0.5, positive: true }], invert: false, feather: 0, adjust: { exposure: 1, contrast: 0, clarity: 0, saturation: 0, temperature: 0 } };
    const photo = mergeRecipe(NEUTRAL_RECIPE, { masks: [mask] });
    const preset = mergeRecipe(NEUTRAL_RECIPE, { contrast: 20, masks: [{ ...mask, id: 'b' }] });
    expect(applyPreset(photo, preset).masks).toEqual([mask]);
  });

  it('lens blur: clamps, drops an invalid focus, stays absent when absent', () => {
    const r = mergeRecipe(NEUTRAL_RECIPE, { lensBlur: { amount: 250, range: -5, focus: { x: 2, y: -1 } } });
    expect(r.lensBlur).toEqual({ amount: 100, range: 0, focus: { x: 1, y: 0 } });
    expect(clampRecipe({ ...NEUTRAL_RECIPE, lensBlur: { amount: 10, range: 40, focus: { x: NaN, y: 0.5 } } }).lensBlur?.focus).toBeNull();
    expect('lensBlur' in clampRecipe(NEUTRAL_RECIPE)).toBe(false);
    expect(clampRecipe({ ...NEUTRAL_RECIPE, lensBlur: null }).lensBlur).toBeNull();
  });

  it('lens blur makes a recipe non-neutral only while amount > 0; presets neither carry nor drop it', () => {
    const on = mergeRecipe(NEUTRAL_RECIPE, { lensBlur: { amount: 1, range: 50, focus: null } });
    expect(isNeutral(on)).toBe(false);
    expect(isNeutral(mergeRecipe(on, { lensBlur: { amount: 0, range: 50, focus: { x: 0.5, y: 0.5 } } }))).toBe(true);
    expect(applyPreset(NEUTRAL_RECIPE, on).lensBlur).toBeUndefined();
    expect(applyPreset(on, NEUTRAL_RECIPE).lensBlur).toEqual(on.lensBlur);
  });

  it('preset applies everything except crop', () => {
    const crop = { x: 0.1, y: 0.1, w: 0.5, h: 0.5, angle: 3, aspect: '1:1' as const };
    const photo = mergeRecipe(NEUTRAL_RECIPE, { crop, exposure: 2, saturation: 40 });
    const preset = mergeRecipe(NEUTRAL_RECIPE, { exposure: -1, contrast: 20, crop: { ...crop, angle: 9 } });
    const out = applyPreset(photo, preset);
    expect(out.crop).toEqual(crop);
    expect(out.exposure).toBe(-1);
    expect(out.contrast).toBe(20);
    expect(out.saturation).toBe(0);
  });
});

const run = (s: History, ...actions: HistoryAction[]) => actions.reduce(historyReducer, s);

describe('history', () => {
  it('coalesces a drag into one undo step', () => {
    let s = run(initHistory(), { type: 'set', key: 'exposure', value: 0.5, commit: false }, { type: 'set', key: 'exposure', value: 1, commit: false });
    expect(s.past).toHaveLength(0);
    expect(s.present.exposure).toBe(1);
    s = run(s, { type: 'commit' });
    expect(s.past).toHaveLength(1);
    s = run(s, { type: 'undo' });
    expect(s.present.exposure).toBe(0);
    s = run(s, { type: 'redo' });
    expect(s.present.exposure).toBe(1);
  });

  it('commits immediately by default and clears redo on a new change', () => {
    let s = run(initHistory(), { type: 'set', key: 'contrast', value: 10 }, { type: 'undo' });
    expect(s.future).toHaveLength(1);
    s = run(s, { type: 'set', key: 'tint', value: 5 });
    expect(s.future).toHaveLength(0);
  });

  it('does not push a no-op commit; undo abandons an in-flight drag', () => {
    let s = run(initHistory(), { type: 'set', key: 'exposure', value: 0, commit: true });
    expect(s.past).toHaveLength(0);
    s = run(s, { type: 'set', key: 'exposure', value: 2, commit: false }, { type: 'undo' });
    expect(s.present.exposure).toBe(0);
  });

  it('reset is undoable and the stack is capped', () => {
    let s = run(initHistory(), { type: 'set', key: 'contrast', value: 10 }, { type: 'reset' });
    expect(isNeutral(s.present)).toBe(true);
    expect(run(s, { type: 'undo' }).present.contrast).toBe(10);
    for (let i = 0; i < MAX_HISTORY + 20; i++) s = run(s, { type: 'set', key: 'contrast', value: (i % 99) + 1 });
    expect(s.past).toHaveLength(MAX_HISTORY);
  });
});

describe('recipe v2', () => {
  it('upgrades a stored v1 recipe with neutral new fields', () => {
    const v1 = { version: 1, exposure: 0.5, curve: [[0, 0], [1, 1]], hsl: {}, crop: null } as never;
    const r = clampRecipe(v1);
    expect(r.version).toBe(2);
    expect(r.exposure).toBe(0.5);
    expect(r.clarity).toBe(0);
    expect(r.grading.midtones).toEqual({ hue: 0, sat: 0 });
    expect(r.subject).toBeNull();
    expect(isNeutral(mergeRecipe(r, { exposure: 0 }))).toBe(true);
  });

  it('clamps one-sided sliders, grading and subject', () => {
    const r = mergeRecipe(NEUTRAL_RECIPE, {
      sharpen: -20, grain: 300,
      grading: { shadows: { hue: 400, sat: 150 }, midtones: { hue: 10, sat: 5 }, highlights: { hue: -5, sat: 0 }, balance: 999 },
      subject: { fg: { exposure: 9, contrast: 0, clarity: 0, saturation: 0, temperature: 0 }, bg: { exposure: 0, contrast: 0, clarity: 0, saturation: 0, temperature: 0, blur: 500 } },
    });
    expect([r.sharpen, r.grain]).toEqual([0, 100]);
    expect(r.grading).toEqual({ shadows: { hue: 360, sat: 100 }, midtones: { hue: 10, sat: 5 }, highlights: { hue: 0, sat: 0 }, balance: 100 });
    expect(r.subject?.fg.exposure).toBe(3);
    expect(r.subject?.bg.blur).toBe(100);
    expect(isNeutral(r)).toBe(false);
  });
});
