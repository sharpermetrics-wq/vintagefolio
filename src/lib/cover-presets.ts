/** Cover Studio presets (client-safe: no server imports). */
export const COVER_PRESETS = ['linen', 'studio', 'white'] as const;
export type CoverPreset = (typeof COVER_PRESETS)[number];

export const COVER_PRESET_LABELS: Record<CoverPreset, string> = {
  linen: 'Warm Linen',
  studio: 'Daylight Studio',
  white: 'Gallery White',
};

export const COVER_PRESET_HINTS: Record<CoverPreset, string> = {
  linen: 'Woven linen, soft window light',
  studio: 'Warm plaster surface, gentle shadow',
  white: 'Clean gallery sweep',
};

export const OUT_OF_COVER_CREDITS = 'Out of cover credits';
