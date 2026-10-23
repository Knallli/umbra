import type { HslBand } from '@/features/editor/recipe';

// Swatches mirror the hue they edit (data, not UI palette), so they are intentionally outside the design tokens.
export const BAND_COLOR: Record<HslBand, string> = {
  red: '#FF3B30', orange: '#FF9500', yellow: '#FFD60A', green: '#34C759',
  aqua: '#32D4DE', blue: '#0A84FF', purple: '#8E5CF7', magenta: '#FF2D92',
};
