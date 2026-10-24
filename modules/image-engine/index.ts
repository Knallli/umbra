import { requireNativeModule, requireNativeView, type EventSubscription } from 'expo';
import { createElement } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

import manifest from './models.json';
import type { MaskPrompt, Recipe } from './src/Recipe.types';

export type { Recipe, HslBand, CurvePoint, Aspect, GradeWheel, MaskAdjust, Mask, MaskPrompt } from './src/Recipe.types';

export type RenderOptions = {
  maxDimension?: number; // long edge in px; omit = full resolution
  format: 'jpeg' | 'heif';
  quality?: number; // 0..1, default 0.9
  destUri?: string; // file:// target; default = new file in cache dir
  hdr?: boolean; // HEIF + ISO gain map (RAW sources with extra range); JPEG and other sources stay SDR
};

/** Scene detected by autoEnhance (ADR 0013). */
export type Scene = 'portrait' | 'landscape' | 'night' | 'snow' | 'sunset' | 'food' | 'architecture' | 'general';

export type PhotoMetadata = {
  width: number;
  height: number;
  captureDate?: string; // ISO 8601, from EXIF DateTimeOriginal (+ OffsetTimeOriginal)
  make?: string;
  model?: string;
  lens?: string;
  iso?: number;
  aperture?: number;
  shutter?: string;
  exposureTime?: number; // seconds
  exposureBias?: number; // EV
  subSecond?: number; // fraction of a second of captureDate (EXIF SubSecTimeOriginal)
  focalLength?: number;
  latitude?: number;
  longitude?: number;
};

export type FaceAnalysis = {
  box: { x: number; y: number; w: number; h: number }; // normalized, top-left origin
  quality?: number; // Vision face capture quality 0..1
  eyeRatio?: number; // smaller eye aspect ratio of the two eyes
  eyesOpen?: boolean; // eyeRatio >= 0.18; absent when the face is too small or has no landmarks
};

export type PhotoAnalysis = {
  version: number;
  width: number;
  height: number;
  aesthetics?: number; // -1..1
  isUtility?: boolean;
  sharpness?: number; // 0..1, absent for a flat region
  faces: FaceAnalysis[];
  featurePrint?: { data: string; revision: number }; // float32 vector, base64
  failed: string[]; // Vision steps that threw; their fields are absent
};

export type Histogram = {
  r: number[]; // 64 bins each, scaled so the tallest bin of all four is 1
  g: number[];
  b: number[];
  luma: number[];
  clipShadows: number; // fraction of pixels with any channel at 0
  clipHighlights: number; // fraction of pixels with any channel at 1
};

export type SubjectMask = {
  uri: string; // file:// grayscale PNG, white = subject
  box: { x: number; y: number; w: number; h: number }; // normalized, top-left origin
};

export type ModelFile = { path: string; url: string; sha256: string; bytes: number };
export type ModelSpec = { id: string; name: string; version: string; license: string; source: string; packages: string[]; files: ModelFile[] };
export type ModelStatus = { state: 'missing' | 'partial' | 'ready'; bytes: number; total: number };
export type ModelProgress = { id: string; written: number; total: number };

/** On-demand ML models (`models.json`, ADR 0010). */
export const MODELS = manifest.models as ModelSpec[];
export const modelSpec = (id: string): ModelSpec => {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown model ${id}`);
  return m;
};

export type MergeMode = 'hdr' | 'focus';
export type MergeResult = { uri: string; width: number; height: number };

export type RenderedEvent = {
  aspect: number; // width / height of the drawn image
  width: number;
  height: number;
  headroom: number; // the screen's potential EDR headroom; 1 = no HDR
};

export type ImageEngineViewProps = {
  src: string;
  recipe: Recipe | null;
  showOriginal?: boolean;
  hdr?: boolean;
  histogram?: boolean;
  style?: StyleProp<ViewStyle>;
  onRendered?: (e: { nativeEvent: RenderedEvent }) => void;
  onHistogram?: (e: { nativeEvent: Histogram }) => void;
};

const NativeView = requireNativeView<ImageEngineViewProps>('ImageEngine');

/** Live Metal preview of `recipe` over `src` (contain-fit); the same render path as `render()` without files. */
export function ImageEngineView({ recipe, ...props }: ImageEngineViewProps) {
  return createElement(NativeView, { ...props, recipe: nativeRecipe(recipe) });
}

// Native records reject null for optional fields: leave crop/subject/lensBlur (and its focus) out.
function nativeRecipe(recipe: Recipe | null): Recipe | null {
  if (!recipe) return null;
  const { crop, subject, lensBlur, ...rest } = recipe;
  return {
    ...rest, ...(crop && { crop }), ...(subject && { subject }),
    ...(lensBlur && { lensBlur: { amount: lensBlur.amount, range: lensBlur.range, ...(lensBlur.focus && { focus: lensBlur.focus }) } }),
  } as Recipe;
}

type ImageEngineNative = {
  render(srcUri: string, recipe: Recipe | null, opts: RenderOptions): Promise<string>;
  autoEnhance(srcUri: string, opts?: { subject?: boolean }): Promise<Partial<Recipe> & { scene?: Scene }>;
  histogram(uri: string): Promise<Histogram>;
  subjectMask(srcUri: string, opts?: { maxDimension?: number }): Promise<SubjectMask | null>;
  readMetadata(srcUri: string): Promise<PhotoMetadata>;
  analyze(srcUri: string): Promise<PhotoAnalysis>;
  mergePhotos(srcUris: string[], mode: MergeMode, outUri: string): Promise<MergeResult>;
  cancelMerge(): Promise<void>;
  maskEncode(srcUri: string): Promise<void>;
  maskFromPrompts(srcUri: string, prompts: MaskPrompt[]): Promise<SubjectMask | null>;
  modelStatus(spec: ModelSpec): Promise<ModelStatus>;
  downloadModel(spec: ModelSpec): Promise<void>;
  cancelModelDownload(id: string): Promise<void>;
  deleteModel(id: string): Promise<void>;
  addListener(event: 'onModelProgress', listener: (e: ModelProgress) => void): EventSubscription;
  addListener(event: 'onMergeProgress', listener: (e: { fraction: number }) => void): EventSubscription;
};

const native = requireNativeModule<ImageEngineNative>('ImageEngine');

/** Renders `recipe` (or nothing if null) over the source and returns a file:// URI. */
export function render(srcUri: string, recipe: Recipe | null, opts: RenderOptions): Promise<string> {
  return native.render(srcUri, nativeRecipe(recipe), opts);
}

/** Suggested slider values (never crop; only non-neutral fields) plus the detected `scene`, which is not a recipe field. */
export function autoEnhance(srcUri: string, opts?: { subject?: boolean }): Promise<Partial<Recipe> & { scene?: Scene }> {
  return native.autoEnhance(srcUri, opts);
}

/** Histogram of an already rendered image file. */
export function histogram(uri: string): Promise<Histogram> {
  return native.histogram(uri);
}

/** Subject mask (Vision) as grayscale PNG plus box; null if no subject was found. */
export function subjectMask(srcUri: string, opts?: { maxDimension?: number }): Promise<SubjectMask | null> {
  return native.subjectMask(srcUri, opts);
}

export function readMetadata(srcUri: string): Promise<PhotoMetadata> {
  return native.readMetadata(srcUri);
}

/** Culling signals (aesthetics, sharpness, faces, feature print) from a <= 1024 px decode; failing Vision steps are listed in `failed`. */
export function analyze(srcUri: string): Promise<PhotoAnalysis> {
  return native.analyze(srcUri);
}

/** Runs the SAM image encoder for this source (cached per file + mtime); call before the first tap. Rejects `ERR_MODEL_MISSING` without the model. */
export function maskEncode(srcUri: string): Promise<void> {
  return native.maskEncode(srcUri);
}

/** Mask for tap prompts (normalized, top-left, uncropped image): grayscale PNG plus box, null if nothing is selected. */
export function maskFromPrompts(srcUri: string, prompts: MaskPrompt[]): Promise<SubjectMask | null> {
  return native.maskFromPrompts(srcUri, prompts);
}

export function modelStatus(id: string): Promise<ModelStatus> {
  return native.modelStatus(modelSpec(id));
}

/** Downloads, verifies (sha256), compiles. Resumes a partial download. Rejects `ERR_CANCELLED`, `ERR_DOWNLOAD`, `ERR_CHECKSUM`. */
export function downloadModel(id: string): Promise<void> {
  return native.downloadModel(modelSpec(id));
}

export function cancelModelDownload(id: string): Promise<void> {
  return native.cancelModelDownload(id);
}

export function deleteModel(id: string): Promise<void> {
  return native.deleteModel(id);
}

export function onModelProgress(listener: (e: ModelProgress) => void): EventSubscription {
  return native.addListener('onModelProgress', listener);
}

/** HDR merge (exposure bracket, 2-9 frames) or focus stack (2-15 frames) into one scene-linear half-float TIFF at `outUri` (ADR 0014). Rejects `ERR_CANCELLED` after `cancelMerge`. */
export function mergePhotos(srcUris: string[], mode: MergeMode, outUri: string): Promise<MergeResult> {
  return native.mergePhotos(srcUris, mode, outUri);
}

/** Stops a running merge at the next frame boundary. */
export function cancelMerge(): Promise<void> {
  return native.cancelMerge();
}

export function onMergeProgress(listener: (e: { fraction: number }) => void): EventSubscription {
  return native.addListener('onMergeProgress', listener);
}
