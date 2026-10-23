import type { Aspect } from '@/features/editor/recipe';

/** Normalized crop rectangle (0..1 of the straightened image, top-left origin). */
export type Rect = { x: number; y: number; w: number; h: number };
export type Corner = 'tl' | 'tr' | 'bl' | 'br';

export const FULL_RECT: Rect = { x: 0, y: 0, w: 1, h: 1 };
export const MIN_SIZE = 0.1;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Pixel aspect (w/h) an aspect chip enforces, or null for free. `imageAspect` = image width / height. */
export function aspectValue(aspect: Aspect, imageAspect: number): number | null {
  switch (aspect) {
    case 'free': return null;
    case 'original': return imageAspect;
    case '1:1': return 1;
    case '4:5': return 4 / 5;
    case '3:2': return 3 / 2;
    case '16:9': return 16 / 9;
  }
}

export const isFull = (r: Rect) => r.x <= 0.001 && r.y <= 0.001 && r.w >= 0.999 && r.h >= 0.999;

/** Translates the rect, keeping it inside the image. */
export function moveRect(r: Rect, dx: number, dy: number): Rect {
  return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) };
}

/** Largest rect with pixel aspect `ratio` that fits the image, centred on `r`'s centre (shifted to stay inside). */
export function fitAspect(r: Rect, ratio: number, imageAspect: number): Rect {
  const k = ratio / imageAspect; // normalized w/h
  let w = Math.min(r.w, r.h * k);
  w = clamp(w, Math.min(MIN_SIZE, 1, k), Math.min(1, k)); // k<1: height-limited by 1
  const h = w / k;
  return { x: clamp(r.x + r.w / 2 - w / 2, 0, 1 - w), y: clamp(r.y + r.h / 2 - h / 2, 0, 1 - h), w, h };
}

/**
 * Drags `corner` to the normalized point (px, py); the opposite corner stays fixed.
 * With `ratio` (pixel w/h) the aspect is enforced and the rect never leaves the image.
 */
export function resizeRect(r: Rect, corner: Corner, px: number, py: number, ratio: number | null, imageAspect: number): Rect {
  const right = corner === 'tr' || corner === 'br';
  const bottom = corner === 'bl' || corner === 'br';
  const ax = right ? r.x : r.x + r.w; // fixed anchor
  const ay = bottom ? r.y : r.y + r.h;
  const maxW = right ? 1 - ax : ax;
  const maxH = bottom ? 1 - ay : ay;
  let w = right ? px - ax : ax - px;
  let h = bottom ? py - ay : ay - py;
  if (ratio === null) {
    w = clamp(w, Math.min(MIN_SIZE, maxW), maxW);
    h = clamp(h, Math.min(MIN_SIZE, maxH), maxH);
  } else {
    const k = ratio / imageAspect;
    w = Math.max(w, h * k);
    w = Math.min(w, maxW, maxH * k);
    w = Math.max(w, Math.min(MIN_SIZE, maxW, maxH * k));
    h = w / k;
  }
  return { x: right ? ax : ax - w, y: bottom ? ay : ay - h, w, h };
}
