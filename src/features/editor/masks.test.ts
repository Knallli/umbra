import { addPrompt, createMask, duplicateMask, freeName, patchMask } from './masks';
import { MAX_MASKS, MAX_PROMPTS, clampRecipe, NEUTRAL_RECIPE } from './recipe';

const pt = (x: number, positive = true) => ({ x, y: 0.5, positive });

describe('masks', () => {
  it('names skip used names', () => {
    const a = createMask([], 'a', 'Maske 2', pt(0.1));
    expect(freeName([a], (n) => `Maske ${n}`)).toBe('Maske 3');
  });

  it('keeps the anchoring first point when the prompt limit is reached', () => {
    let m = createMask([], 'a', 'A', pt(0.01));
    for (let i = 1; i <= MAX_PROMPTS + 3; i++) m = addPrompt(m, pt(0.02 * i + 0.01, i % 2 === 0));
    expect(m.prompts).toHaveLength(MAX_PROMPTS);
    expect(m.prompts[0].x).toBe(0.01);
    expect(m.prompts.at(-1)!.x).toBeCloseTo(0.02 * (MAX_PROMPTS + 3) + 0.01);
  });

  it('duplicates in place, deep, and respects the limit', () => {
    const a = createMask([], 'a', 'A', pt(0.2));
    const out = duplicateMask([a], 'a', 'b', 'Kopie');
    expect(out.map((m) => m.id)).toEqual(['a', 'b']);
    expect(out[1].name).toBe('A Kopie');
    out[1].prompts[0].x = 0.9;
    expect(out[0].prompts[0].x).toBe(0.2);
    const full = Array.from({ length: MAX_MASKS }, (_, i) => createMask([], `m${i}`, `M${i}`, pt(0.5)));
    expect(duplicateMask(full, 'm0', 'x', 'Kopie')).toBe(full);
  });

  it('patched masks survive clampRecipe', () => {
    const a = patchMask([createMask([], 'a', 'A', pt(0.2))], 'a', { feather: 40, invert: true });
    expect(clampRecipe({ ...NEUTRAL_RECIPE, masks: a }).masks).toEqual(a);
  });
});
