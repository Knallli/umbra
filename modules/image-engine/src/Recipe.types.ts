// Must stay structurally identical to docs/CONTRACTS.md §1 (the app has its own copy).
export type HslBand = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';
export type CurvePoint = [x: number, y: number];
export type Aspect = 'free' | 'original' | '1:1' | '4:5' | '3:2' | '16:9';
export type GradeWheel = { hue: number; sat: number };
export type MaskAdjust = { exposure: number; contrast: number; clarity: number; saturation: number; temperature: number };
export type MaskPrompt = { x: number; y: number; positive: boolean };
export type Mask = { id: string; name: string; prompts: MaskPrompt[]; invert: boolean; feather: number; adjust: MaskAdjust };

export type Recipe = {
  version: 2;
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  texture: number;
  clarity: number;
  dehaze: number;
  temperature: number;
  tint: number;
  vibrance: number;
  saturation: number;
  sharpen: number;
  noise: number;
  colorNoise: number;
  vignette: number;
  grain: number;
  curve: CurvePoint[];
  hsl: Record<HslBand, { h: number; s: number; l: number }>;
  grading: { shadows: GradeWheel; midtones: GradeWheel; highlights: GradeWheel; balance: number };
  subject: { fg: MaskAdjust; bg: MaskAdjust & { blur: number } } | null;
  masks?: Mask[];
  lensBlur?: { amount: number; range: number; focus: { x: number; y: number } | null } | null;
  crop: { x: number; y: number; w: number; h: number; angle: number; aspect: Aspect } | null;
};
