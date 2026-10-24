import { isNeutral, mergeRecipe, NEUTRAL_RECIPE } from './recipe';
import { syncRecipe, SYNC_GROUPS } from './sync';

const R = (p: Parameters<typeof mergeRecipe>[1]) => mergeRecipe(NEUTRAL_RECIPE, p);

const sourceAuto = R({ exposure: 0.5, shadows: 20, temperature: 10, vibrance: 15 });
const source = R({
  exposure: 0.8, shadows: 10, temperature: 14, vibrance: 30, clarity: 12, sharpen: 20, vignette: -10,
  curve: [[0, 0], [0.5, 0.4], [1, 1]],
  hsl: { red: { h: 5, s: -10, l: 0 } },
  grading: { shadows: { hue: 210, sat: 20 }, midtones: { hue: 0, sat: 0 }, highlights: { hue: 40, sat: 10 }, balance: 5 },
  subject: { fg: { exposure: 0.2, contrast: 0, clarity: 10, saturation: 0, temperature: 0 }, bg: { exposure: -0.3, contrast: 0, clarity: 0, saturation: -10, temperature: 0, blur: 0 } },
  crop: { x: 0, y: 0, w: 0.5, h: 0.5, angle: 0, aspect: '1:1' },
  masks: [{ id: 'm', name: 'm', prompts: [{ x: 0.5, y: 0.5, positive: true }], invert: false, feather: 0, adjust: { exposure: 1, contrast: 0, clarity: 0, saturation: 0, temperature: 0 } }],
  lensBlur: { amount: 40, range: 50, focus: null },
});
const targetAuto = R({ exposure: -0.4, shadows: 40, temperature: -6, vibrance: 5 });
const target = R({ exposure: 0.1, grain: 9, crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8, angle: 3, aspect: 'free' } });

describe('syncRecipe', () => {
  it('re-meters: keeps the offset from the source auto on top of the target auto', () => {
    const out = syncRecipe(source, sourceAuto, target, targetAuto, ['light', 'color'], true);
    expect(out.exposure).toBeCloseTo(-0.4 + 0.3); // +0.3 EV over auto
    expect(out.shadows).toBeCloseTo(40 - 10);
    expect(out.temperature).toBeCloseTo(-6 + 4);
    expect(out.tint).toBe(0);
  });

  it('copies metered fields absolutely without re-metering', () => {
    const out = syncRecipe(source, sourceAuto, target, targetAuto, ['light', 'color'], false);
    expect(out.exposure).toBe(0.8);
    expect(out.temperature).toBe(14);
  });

  it('never re-meters non-metered sliders', () => {
    const out = syncRecipe(source, sourceAuto, target, targetAuto, ['color', 'effects', 'details'], true);
    expect(out.vibrance).toBe(30);
    expect(out.clarity).toBe(12);
    expect(out.sharpen).toBe(20);
    expect(out.vignette).toBe(-10);
  });

  it('only touches the selected groups', () => {
    const out = syncRecipe(source, sourceAuto, target, targetAuto, ['effects'], true);
    expect(out.clarity).toBe(12);
    expect(out.grain).toBe(0); // the group is replaced, including the target's own grain
    expect(out.exposure).toBe(0.1);
    expect(out.vibrance).toBe(0);
    expect(out.curve).toEqual(target.curve);
    expect(out.subject).toBeNull();
  });

  it('copies curve, hsl, grading and subject as objects', () => {
    const out = syncRecipe(source, sourceAuto, target, targetAuto, ['curve', 'hsl', 'grading', 'subject'], true);
    expect(out.curve).toEqual(source.curve);
    expect(out.hsl.red).toEqual({ h: 5, s: -10, l: 0 });
    expect(out.grading).toEqual(source.grading);
    expect(out.subject).toEqual(source.subject);
  });

  it('never pastes crop, masks or lens blur', () => {
    const out = syncRecipe(source, sourceAuto, target, targetAuto, [...SYNC_GROUPS], true);
    expect(out.crop).toEqual(target.crop);
    expect(out.masks).toEqual([]);
    expect(out.lensBlur).toBeUndefined();
  });

  it('clamps to the slider ranges', () => {
    const out = syncRecipe(R({ exposure: 2.5 }), R({ exposure: 0 }), target, R({ exposure: 2 }), ['light'], true);
    expect(out.exposure).toBe(3);
    const low = syncRecipe(R({ shadows: -90 }), R({ shadows: 0 }), target, R({ shadows: -50 }), ['light'], true);
    expect(low.shadows).toBe(-100);
  });

  it('with no groups returns the target unchanged', () => {
    const out = syncRecipe(source, sourceAuto, target, targetAuto, [], true);
    expect(out).toEqual(mergeRecipe(target, {}));
    expect(isNeutral(syncRecipe(NEUTRAL_RECIPE, NEUTRAL_RECIPE, NEUTRAL_RECIPE, NEUTRAL_RECIPE, [...SYNC_GROUPS], true))).toBe(true);
  });
});
