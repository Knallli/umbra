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
