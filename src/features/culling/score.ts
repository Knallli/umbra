import type { PhotoAnalysis } from 'image-engine';

/** Thresholds, tuned in docs/adr/0009-smart-culling.md. */
export const ANALYSIS_VERSION = 1;
export const SHARP_MIN = 0.3; // sharpness below = blurry
export const BEST_QUALITY = 0.6; // singles at or above are "Beste"
export const BURST_GAP_MS = 2000; // consecutive frames further apart never join
export const BURST_GAP_NO_PRINT_MS = 1000; // time-only fallback when a feature print is missing
export const BURST_DISTANCE = 0.55; // L2 distance of VNFeaturePrint (768 floats): same scene with shift/zoom/rotation 0.09..0.42, different scenes median 1.05
const PENALTY = 0.3;

export type AnalysisRow = {
  version: number;
  aesthetics: number | null;
  sharpness: number | null;
  faces: number;
  eyesClosed: number;
  faceQuality: number | null;
  quality: number | null;
  featurePrint: string | null; // '<revision>:<base64>'
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Composite 0..1 of the known parts: sharpness, (aesthetics + 1) / 2, face quality; null if none is known. */
export function qualityOf(p: { sharpness: number | null; aesthetics: number | null; faceQuality: number | null }): number | null {
  const parts = [p.sharpness, p.aesthetics === null ? null : (p.aesthetics + 1) / 2, p.faceQuality].filter((x): x is number => x !== null);
  return mean(parts);
}

export const isBlurry = (sharpness: number | null | undefined) => sharpness != null && sharpness < SHARP_MIN;

/** Flattens the engine result into the stored columns; a missing field stays null (= unknown). */
export function toRow(a: PhotoAnalysis): AnalysisRow {
  const row = {
    aesthetics: a.aesthetics ?? null,
    sharpness: a.sharpness ?? null,
    faceQuality: mean(a.faces.map((f) => f.quality).filter((q): q is number => q !== undefined)),
  };
  return {
    version: a.version,
    ...row,
    faces: a.faces.length,
    eyesClosed: a.faces.filter((f) => f.eyesOpen === false).length,
    quality: qualityOf(row),
    featurePrint: a.featurePrint ? `${a.featurePrint.revision}:${a.featurePrint.data}` : null,
  };
}

export type Print = { revision: number; v: Float32Array };

/** Parses a stored '<revision>:<base64 float32>' print; null if malformed. */
export function parsePrint(s: string | null): Print | null {
  const i = s?.indexOf(':') ?? -1;
  if (!s || i < 1) return null;
  try {
    const bin = atob(s.slice(i + 1));
    if (!bin.length || bin.length % 4) return null;
    const bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
    return { revision: Number(s.slice(0, i)), v: new Float32Array(bytes.buffer) };
  } catch {
    return null;
  }
}

/** Euclidean distance (what VNFeaturePrintObservation.computeDistance returns); Infinity when not comparable. */
export function distance(a: Print, b: Print): number {
  if (a.revision !== b.revision || a.v.length !== b.v.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.v.length; i++) s += (a.v[i] - b.v[i]) ** 2;
  return Math.sqrt(s);
}

export type BurstItem = {
  id: string;
  fileName: string;
  t: number | null; // capture time in ms (only differences matter)
  print: Print | null;
  quality: number | null;
  sharpness: number | null;
  eyesClosed: number;
};
export type Burst = { burstId: string; ids: string[]; bestId: string };

/** Higher is better: quality (0.5 when unknown), -0.3 for blurry, -0.3 for closed eyes. Ties go to the earlier frame. */
export function bestOfBurst(items: BurstItem[]): string {
  const score = (p: BurstItem) => (p.quality ?? 0.5) - (isBlurry(p.sharpness) ? PENALTY : 0) - (p.eyesClosed > 0 ? PENALTY : 0);
  return items.reduce((best, p) => (score(p) > score(best) ? p : best)).id;
}

const linked = (a: BurstItem, b: BurstItem) => {
  if (a.t === null || b.t === null) return false;
  const dt = Math.abs(b.t - a.t);
  if (a.print && b.print) return dt <= BURST_GAP_MS && distance(a.print, b.print) < BURST_DISTANCE;
  return dt <= BURST_GAP_NO_PRINT_MS;
};

/** Chains consecutive frames (by capture time) into bursts of two or more; each gets its best member. */
export function groupBursts(items: BurstItem[]): Burst[] {
  const sorted = [...items].sort((a, b) => (a.t ?? 0) - (b.t ?? 0) || a.fileName.localeCompare(b.fileName));
  const groups: BurstItem[][] = [];
  for (const p of sorted) {
    const last = groups.at(-1);
    if (last && linked(last.at(-1)!, p)) last.push(p);
    else groups.push([p]);
  }
  return groups.filter((g) => g.length > 1).map((g) => ({ burstId: `b-${g[0].id}`, ids: g.map((p) => p.id), bestId: bestOfBurst(g) }));
}
