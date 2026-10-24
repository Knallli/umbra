import type { PhotoAnalysis } from 'image-engine';
import { bestOfBurst, distance, groupBursts, isBlurry, parsePrint, qualityOf, toRow, type BurstItem, type Print } from './score';

const print = (...v: number[]): Print => ({ revision: 2, v: new Float32Array(v) });
const item = (id: string, t: number | null, over: Partial<BurstItem> = {}): BurstItem => ({
  id, fileName: `${id}.JPG`, t, print: print(0, 0), quality: 0.6, sharpness: 0.8, eyesClosed: 0, ...over,
});

describe('toRow', () => {
  it('flattens an analysis and leaves failed parts unknown', () => {
    const a: PhotoAnalysis = {
      version: 1, width: 1024, height: 683, sharpness: 0.5, aesthetics: 0.2,
      faces: [{ box: { x: 0, y: 0, w: 0.2, h: 0.3 }, quality: 0.8, eyesOpen: true }, { box: { x: 0.5, y: 0, w: 0.2, h: 0.3 }, quality: 0.4, eyesOpen: false }, { box: { x: 0.8, y: 0, w: 0.02, h: 0.02 } }],
      featurePrint: { data: 'AAAA', revision: 2 }, failed: [],
    };
    expect(toRow(a)).toEqual({ version: 1, aesthetics: 0.2, sharpness: 0.5, faces: 3, eyesClosed: 1, faceQuality: expect.closeTo(0.6), quality: expect.closeTo((0.5 + 0.6 + 0.6) / 3), featurePrint: '2:AAAA' });
    const bare = toRow({ version: 1, width: 1, height: 1, faces: [], failed: ['aesthetics', 'featurePrint'] });
    expect(bare).toMatchObject({ aesthetics: null, sharpness: null, faceQuality: null, quality: null, featurePrint: null, faces: 0, eyesClosed: 0 });
  });

  it('qualityOf averages what is known', () => {
    expect(qualityOf({ sharpness: 1, aesthetics: null, faceQuality: null })).toBe(1);
    expect(qualityOf({ sharpness: 0.5, aesthetics: -1, faceQuality: 1 })).toBeCloseTo(0.5);
  });

  it('isBlurry treats unknown as not blurry', () => {
    expect([isBlurry(0.29), isBlurry(0.3), isBlurry(null), isBlurry(undefined)]).toEqual([true, false, false, false]);
  });
});

describe('prints', () => {
  it('parses and compares', () => {
    const bytes = new Uint8Array(new Float32Array([3, 4]).buffer);
    const p = parsePrint(`2:${btoa(String.fromCharCode(...bytes))}`)!;
    expect(Array.from(p.v)).toEqual([3, 4]);
    expect(distance(p, print(0, 0))).toBe(5);
    expect(distance(p, { revision: 3, v: p.v })).toBe(Infinity);
    expect([parsePrint(null), parsePrint('nocolon'), parsePrint('2:@@@'), parsePrint('2:AAA=')]).toEqual([null, null, null, null]);
  });
});

describe('groupBursts', () => {
  it('chains frames within 2 s that look alike and splits on time or content', () => {
    const items = [
      item('a', 0), item('b', 1500), item('c', 3000), // chained: each step <= 2 s although a..c is 3 s
      item('d', 3500, { print: print(5, 5) }),         // 0.5 s later but a different scene
      item('e', 9000),                                 // far later, alone
    ];
    const out = groupBursts(items);
    expect(out.map((b) => b.ids)).toEqual([['a', 'b', 'c']]);
    expect(out[0].burstId).toBe('b-a');
  });

  it('sorts input, falls back to time only (1 s) without prints, never joins unknown times', () => {
    const noPrint = { print: null };
    const out = groupBursts([item('y', 900, noPrint), item('x', 0, noPrint), item('z', 2500, noPrint), item('n', null)]);
    expect(out.map((b) => b.ids)).toEqual([['x', 'y']]);
  });

  it('picks the best member: sharp and eyes open beat a higher raw quality', () => {
    const picked = bestOfBurst([
      item('blurry', 0, { quality: 0.9, sharpness: 0.1 }),
      item('blink', 1, { quality: 0.85, eyesClosed: 1 }),
      item('good', 2, { quality: 0.7 }),
      item('good2', 3, { quality: 0.7 }),
    ]);
    expect(picked).toBe('good');
    expect(bestOfBurst([item('u', 0, { quality: null, sharpness: null }), item('v', 1, { quality: 0.4 })])).toBe('u'); // unknown counts as 0.5
  });
});
