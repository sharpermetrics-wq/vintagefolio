import { GoogleGenAI, type Part } from '@google/genai';
import type { ResearchEngine, ResearchGroundingSource, ResearchMode } from './types';

/**
 * Server-side AI gateway. Every AI call runs inside the Vercel route that needs it:
 * Gemini is the primary engine and DeepSeek is a silent fallback used only when the
 * Gemini call throws (missing key, quota, network, empty response…).
 */

export const DEFAULT_GEMINI_FAST_MODEL = 'gemini-2.5-flash';
export const DEFAULT_GEMINI_DETAILED_MODEL = 'gemini-2.5-pro';
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

/** Fast + Lightning (sourcing) + listings use the fast model; Detailed uses the detailed model. */
export function geminiModelFor(mode: ResearchMode): string {
  if (mode === 'detailed') {
    return process.env.GEMINI_DETAILED_MODEL?.trim() || DEFAULT_GEMINI_DETAILED_MODEL;
  }
  return process.env.GEMINI_FAST_MODEL?.trim() || DEFAULT_GEMINI_FAST_MODEL;
}

export interface AiRequest {
  /** data:image/...;base64,... URLs (already resized server-side). */
  images: string[];
  prompt: string;
  mode: ResearchMode;
  /** Enable native Google Search grounding (Gemini only). */
  grounded?: boolean;
}

export interface AiResponse {
  text: string;
  engine: ResearchEngine;
  model: string;
  groundingSources: ResearchGroundingSource[];
}

let geminiClient: GoogleGenAI | null = null;
let geminiClientKey: string | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured on the server');
  if (!geminiClient || geminiClientKey !== apiKey) {
    geminiClient = new GoogleGenAI({ apiKey });
    geminiClientKey = apiKey;
  }
  return geminiClient;
}

export function dataUrlToInlinePart(dataUrl: string): Part | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  return { inlineData: { mimeType: match[1], data: match[2] } };
}

export async function callGemini(request: AiRequest): Promise<AiResponse> {
  const ai = getGeminiClient();
  const model = geminiModelFor(request.mode);
  const imageParts = request.images.map(dataUrlToInlinePart).filter((p): p is Part => p !== null);

  const response = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts: [...imageParts, { text: request.prompt }] }],
    config: request.grounded
      ? // JSON mime type cannot be combined with tools; prompts already demand JSON.
        { tools: [{ googleSearch: {} }], temperature: 0.4 }
      : { responseMimeType: 'application/json', temperature: 0.4 },
  });

  const text = response.text;
  if (!text || !text.trim()) throw new Error('Gemini returned an empty response');

  const seen = new Set<string>();
  const groundingSources: ResearchGroundingSource[] = [];
  for (const chunk of response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? []) {
    const uri = chunk.web?.uri;
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    groundingSources.push({ title: chunk.web?.title || uri, url: uri });
  }

  return { text, engine: 'gemini', model, groundingSources };
}

export async function callDeepSeekChat(
  apiKey: string,
  imageDataUrls: string[],
  promptText: string,
  model = process.env.DEEPSEEK_MODEL?.trim() || DEFAULT_DEEPSEEK_MODEL
): Promise<string> {
  const content: Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  > = [
    ...imageDataUrls.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
    { type: 'text' as const, text: promptText },
  ];

  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content }],
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`DeepSeek API error (${res.status}): ${errBody.slice(0, 300)}`);
  }

  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('DeepSeek returned an empty response');
  return text;
}

export async function callDeepSeek(request: AiRequest): Promise<AiResponse> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error('DEEPSEEK_API_KEY is not configured on the server');
  const model = process.env.DEEPSEEK_MODEL?.trim() || DEFAULT_DEEPSEEK_MODEL;
  const text = await callDeepSeekChat(apiKey, request.images, request.prompt, model);
  return { text, engine: 'deepseek', model, groundingSources: [] };
}

/**
 * Gemini first; on any Gemini error fall back to DeepSeek silently (the caller records
 * `engine: 'deepseek'`). If DeepSeek also fails, the Gemini error is surfaced because it
 * is the primary path the operator needs to fix.
 */
export async function generateWithFallback(request: AiRequest): Promise<AiResponse> {
  try {
    return await callGemini(request);
  } catch (geminiErr) {
    const geminiMessage = geminiErr instanceof Error ? geminiErr.message : String(geminiErr);
    console.warn('Gemini call failed, falling back to DeepSeek:', geminiMessage);
    try {
      return await callDeepSeek(request);
    } catch (deepseekErr) {
      const deepseekMessage = deepseekErr instanceof Error ? deepseekErr.message : String(deepseekErr);
      throw new Error(`AI request failed (Gemini: ${geminiMessage}; DeepSeek: ${deepseekMessage})`);
    }
  }
}

/** Aggregate engine across multi-pass flows: any DeepSeek pass marks the whole job DeepSeek. */
export function combineEngines(engines: ResearchEngine[]): ResearchEngine {
  return engines.includes('deepseek') ? 'deepseek' : 'gemini';
}
