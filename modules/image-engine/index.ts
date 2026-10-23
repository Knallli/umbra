import { requireNativeModule } from 'expo';

import type { Recipe } from './src/Recipe.types';

export type { Recipe, HslBand, CurvePoint, Aspect } from './src/Recipe.types';

export type RenderOptions = {
  maxDimension?: number; // long edge in px; omit = full resolution
  format: 'jpeg' | 'heif';
  quality?: number; // 0..1, default 0.9
  destUri?: string; // file:// target; default = new file in cache dir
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

type ImageEngineNative = {
  render(srcUri: string, recipe: Recipe | null, opts: RenderOptions): Promise<string>;
  autoEnhance(srcUri: string): Promise<Partial<Recipe>>;
  readMetadata(srcUri: string): Promise<PhotoMetadata>;
};

const native = requireNativeModule<ImageEngineNative>('ImageEngine');

/** Renders `recipe` (or nothing if null) over the source and returns a file:// URI. */
export function render(srcUri: string, recipe: Recipe | null, opts: RenderOptions): Promise<string> {
  return native.render(srcUri, recipe, opts);
}

/** Suggested slider values (never crop); only non-neutral fields are present. */
export function autoEnhance(srcUri: string): Promise<Partial<Recipe>> {
  return native.autoEnhance(srcUri);
}

export function readMetadata(srcUri: string): Promise<PhotoMetadata> {
  return native.readMetadata(srcUri);
}
