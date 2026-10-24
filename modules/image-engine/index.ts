import { requireNativeModule, requireNativeView } from 'expo';
import { createElement } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

import type { Recipe } from './src/Recipe.types';

export type { Recipe, HslBand, CurvePoint, Aspect, GradeWheel, MaskAdjust } from './src/Recipe.types';

export type RenderOptions = {
  maxDimension?: number; // long edge in px; omit = full resolution
  format: 'jpeg' | 'heif';
  quality?: number; // 0..1, default 0.9
  destUri?: string; // file:// target; default = new file in cache dir
  hdr?: boolean; // HEIF + ISO gain map (RAW sources with extra range); JPEG and other sources stay SDR
};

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
  // Native records reject null for optional fields: leave crop/subject out instead.
  const { crop, subject, ...rest } = recipe ?? ({} as Recipe);
  const clean = recipe && { ...rest, ...(crop && { crop }), ...(subject && { subject }) };
  return createElement(NativeView, { ...props, recipe: clean as unknown as Recipe | null });
}

type ImageEngineNative = {
  render(srcUri: string, recipe: Recipe | null, opts: RenderOptions): Promise<string>;
  autoEnhance(srcUri: string, opts?: { subject?: boolean }): Promise<Partial<Recipe>>;
  histogram(uri: string): Promise<Histogram>;
  subjectMask(srcUri: string, opts?: { maxDimension?: number }): Promise<SubjectMask | null>;
  readMetadata(srcUri: string): Promise<PhotoMetadata>;
  analyze(srcUri: string): Promise<PhotoAnalysis>;
};

const native = requireNativeModule<ImageEngineNative>('ImageEngine');

/** Renders `recipe` (or nothing if null) over the source and returns a file:// URI. */
export function render(srcUri: string, recipe: Recipe | null, opts: RenderOptions): Promise<string> {
  return native.render(srcUri, recipe, opts);
}

/** Suggested slider values (never crop); only non-neutral fields are present. */
export function autoEnhance(srcUri: string, opts?: { subject?: boolean }): Promise<Partial<Recipe>> {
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
