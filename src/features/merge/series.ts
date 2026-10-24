import type { MergeMode, PhotoMetadata } from 'image-engine';

export const FRAMES: Record<MergeMode, { min: number; max: number }> = { hdr: { min: 2, max: 9 }, focus: { min: 2, max: 15 } };
/** Exposure settings that differ by at least this many EV make a bracket (HDR), anything else is a focus series. */
export const HDR_SPREAD_EV = 0.7;
/** Neighbouring frames of one series are shot within this many seconds of each other. */
export const SERIES_GAP_S = 5;

/** `raw`: the frame has a RAW original; `mergeMode`: the photo is itself a merge result. Both optional (unknown = ordinary). */
export type Frame = { captureDate: string | null; width: number; height: number; metadata: PhotoMetadata | null; raw?: boolean; mergeMode?: MergeMode | null };
export type MergeBlock = 'merged' | 'needsRaw';

/** Why these frames cannot be merged in `mode`: a merge result is no frame, HDR needs RAW (linear data). */
export function mergeBlock(frames: Frame[], mode: MergeMode): MergeBlock | null {
  if (frames.some((f) => f.mergeMode)) return 'merged';
  return mode === 'hdr' && frames.some((f) => f.raw === false) ? 'needsRaw' : null;
}
export type SeriesIssue = 'time' | 'lens' | 'size';

/** Exposure value of the camera settings at ISO 100: log2(N^2 / t) - log2(ISO / 100). */
function settingsEv(m: PhotoMetadata | null): number | null {
  if (!m?.exposureTime || !m.aperture) return null;
  return Math.log2((m.aperture * m.aperture) / m.exposureTime) - Math.log2((m.iso ?? 100) / 100);
}

const spread = (v: (number | null)[]) => {
  const n = v.filter((x): x is number => x !== null);
  return n.length > 1 ? Math.max(...n) - Math.min(...n) : null;
};

/** Largest difference in exposure between the frames, from shutter/aperture/ISO or the EXIF bias; null when neither is known. */
export function exposureSpread(frames: Frame[]): number | null {
  const s = [spread(frames.map((f) => settingsEv(f.metadata))), spread(frames.map((f) => f.metadata?.exposureBias ?? null))].filter((x): x is number => x !== null);
  return s.length ? Math.max(...s) : null;
}

export const suggestMode = (frames: Frame[]): MergeMode => ((exposureSpread(frames) ?? Infinity) >= HDR_SPREAD_EV ? 'hdr' : 'focus');

/** Capture time in ms, with the sub-second part when EXIF has one; null when unknown. */
export function captureMs(f: Frame): number | null {
  const t = f.captureDate ? Date.parse(f.captureDate) : NaN;
  return Number.isNaN(t) ? null : t + (f.metadata?.subSecond ?? 0) * 1000;
}

/** Frames in capture order (unknown times keep their place at the end). */
export const byCapture = <T extends Frame>(frames: T[]): T[] =>
  [...frames].sort((a, b) => (captureMs(a) ?? Infinity) - (captureMs(b) ?? Infinity));

/** Why the selection does not look like one series: gaps > 5 s between neighbours, different focal length or size. */
export function seriesIssues(frames: Frame[]): SeriesIssue[] {
  const issues: SeriesIssue[] = [];
  const t = byCapture(frames).map(captureMs).filter((x): x is number => x !== null);
  if (t.some((x, i) => i > 0 && x - t[i - 1] > SERIES_GAP_S * 1000)) issues.push('time');
  const focal = frames.map((f) => f.metadata?.focalLength).filter((x): x is number => x !== undefined);
  if (focal.some((x) => Math.abs(x - focal[0]) > 0.5)) issues.push('lens');
  if (frames.some((f) => f.width !== frames[0].width || f.height !== frames[0].height)) issues.push('size');
  return issues;
}

/**
 * Photos near `current` (within 5 s, same size and focal length) whose EXIF exposure bias differs by an HDR step: an exposure
 * bracket. Uses stored metadata only, so photos imported before ADR 0014 (no bias in the row) never match.
 */
export function bracketNeighbours<T extends Frame & { id: string }>(current: T, all: T[]): T[] {
  const at = captureMs(current);
  if (at === null || current.metadata?.exposureBias === undefined) return [];
  const near = all.filter((p) => {
    const t = captureMs(p);
    return !p.mergeMode && t !== null && Math.abs(t - at) <= SERIES_GAP_S * 1000 && p.metadata?.exposureBias !== undefined && seriesIssues([current, p]).filter((i) => i !== 'time').length === 0;
  });
  return (exposureSpread(near) ?? 0) >= HDR_SPREAD_EV && near.some((p) => p.id === current.id) ? byCapture(near) : [];
}
