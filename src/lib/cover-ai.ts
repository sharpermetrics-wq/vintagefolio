import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import type { CoverPreset } from './cover-presets';

/** AI Cover Studio: Gemini background replacement + sharp normalisation. */

export const DEFAULT_GEMINI_IMAGE_MODEL = 'gemini-2.5-flash-image';
export const COVER_MAX_EDGE = 2048;
export const COVER_JPEG_QUALITY = 90;
export const COVER_THUMB_EDGE = 400;
export const COVER_THUMB_QUALITY = 78;

const PRESET_SCENES: Record<CoverPreset, string> = {
  linen: 'a warm unbleached woven linen tabletop with soft natural side window light',
  studio: 'a warm off-white plaster/stone boutique surface with a gentle natural shadow',
  white: 'a clean bright gallery-white seamless sweep with a subtle natural grounding shadow',
};

export function imageModel(env: NodeJS.ProcessEnv = process.env): string {
  return env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_GEMINI_IMAGE_MODEL;
}

/** Strict vintage-integrity prompt: only the background/surface may change. */
export function buildCoverPrompt(preset: CoverPreset): string {
  return [
    'You are editing a product photo of a single vintage item for a resale listing cover.',
    `Replace ONLY the background and the surface the item rests on with ${PRESET_SCENES[preset]}.`,
    'The item itself is evidence of its condition and must stay exactly as photographed:',
    '- preserve its exact geometry, proportions, silhouette, scale and camera angle;',
    '- preserve every chip, crack, crazing line, scratch, stain, wear mark and patina;',
    "- preserve exact colours and glaze/finish (no colour correction of the item, no saturation boost);",
    "- preserve maker's marks, backstamps, labels, tags, text and patterns exactly, legible and unaltered;",
    '- do not clean, repair, restore, sharpen, smooth, re-texture or re-light the item beyond the natural light falling on it from the new scene.',
    'Never add props, other objects, hands, text, captions, logos, borders or watermarks. Never remove parts of the item.',
    'Keep the item centred and fully in frame with natural, physically plausible contact shadows.',
    'Return one photorealistic image only.',
  ].join('\n');
}

let client: GoogleGenAI | null = null;
function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured on the server');
  client ??= new GoogleGenAI({ apiKey });
  return client;
}

export interface GeneratedCover {
  image: Buffer;
  model: string;
}

/** One Gemini image-edit call. Throws a clean message when no image comes back. */
export async function generateCoverImage(source: Buffer, preset: CoverPreset): Promise<GeneratedCover> {
  const model = imageModel();
  // Send a bounded JPEG so large originals stay well inside request limits.
  const input = await sharp(source).rotate().resize(COVER_MAX_EDGE, COVER_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 92 }).toBuffer();
  const response = await getClient().models.generateContent({
    model,
    contents: [
      {
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'image/jpeg', data: input.toString('base64') } },
          { text: buildCoverPrompt(preset) },
        ],
      },
    ],
  });
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const data = parts.find((p) => p.inlineData?.data)?.inlineData?.data;
  if (!data) throw new Error('The AI did not return a cover image. Try again.');
  return { image: Buffer.from(data, 'base64'), model };
}

export interface NormalizedCover {
  jpeg: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
}

/** JPEG q90 (max 2048px) + 400px WebP thumbnail. */
export async function normalizeCover(image: Buffer): Promise<NormalizedCover> {
  const { data: jpeg, info } = await sharp(image)
    .rotate()
    .resize(COVER_MAX_EDGE, COVER_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: COVER_JPEG_QUALITY, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  const thumb = await sharp(jpeg)
    .resize(COVER_THUMB_EDGE, COVER_THUMB_EDGE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: COVER_THUMB_QUALITY })
    .toBuffer();
  return { jpeg, thumb, width: info.width, height: info.height };
}
