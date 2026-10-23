// Must stay structurally identical to docs/CONTRACTS.md §1 (the app has its own copy).
export type HslBand = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';
export type CurvePoint = [x: number, y: number];
export type Aspect = 'free' | 'original' | '1:1' | '4:5' | '3:2' | '16:9';

export type Recipe = {
  version: 1;
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
  vibrance: number;
  saturation: number;
  curve: CurvePoint[];
  hsl: Record<HslBand, { h: number; s: number; l: number }>;
  crop: { x: number; y: number; w: number; h: number; angle: number; aspect: Aspect } | null;
};
