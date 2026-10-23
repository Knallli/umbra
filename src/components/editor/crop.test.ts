import { aspectValue, fitAspect, moveRect, resizeRect, type Rect } from './crop';

const inside = (r: Rect) => r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 1 + 1e-9 && r.y + r.h <= 1 + 1e-9;
const pixelRatio = (r: Rect, imageAspect: number) => (r.w * imageAspect) / r.h;

describe('crop helpers', () => {
  it('keeps a moved rect inside the image', () => {
    const r = moveRect({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, 5, -5);
    expect(r).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
  });

  it('fits a 1:1 rect into a 3:2 image and enforces the pixel ratio', () => {
    const r = fitAspect({ x: 0, y: 0, w: 1, h: 1 }, 1, 3 / 2);
    expect(inside(r)).toBe(true);
    expect(pixelRatio(r, 3 / 2)).toBeCloseTo(1);
    expect(r.h).toBeCloseTo(1);
  });

  it('resizes freely from a corner, clamped to the image', () => {
    const r = resizeRect({ x: 0.2, y: 0.2, w: 0.4, h: 0.4 }, 'br', 2, 2, null, 1.5);
    expect(r).toEqual({ x: 0.2, y: 0.2, w: 0.8, h: 0.8 });
  });

  it('enforces aspect while resizing and never leaves the image', () => {
    for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
      for (const [px, py] of [[-1, -1], [2, 2], [0.5, 0.5], [0.95, 0.1]]) {
        const ratio = aspectValue('16:9', 1.5)!;
        const r = resizeRect({ x: 0.3, y: 0.3, w: 0.3, h: 0.3 * 1.5 / (16 / 9) }, corner, px, py, ratio, 1.5);
        expect(inside(r)).toBe(true);
        expect(pixelRatio(r, 1.5)).toBeCloseTo(ratio);
      }
    }
  });
});
