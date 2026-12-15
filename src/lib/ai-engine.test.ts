import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { generateContent, GoogleGenAI } = vi.hoisted(() => {
  const generateContent = vi.fn();
  const GoogleGenAI = vi.fn(function (this: { models: unknown }) {
    this.models = { generateContent };
  });
  return { generateContent, GoogleGenAI };
});
vi.mock('@google/genai', () => ({ GoogleGenAI }));

import {
  DEFAULT_GEMINI_FAST_MODEL,
  combineEngines,
  generateWithFallback,
  geminiModelFor,
} from './ai-engine';

const fetchMock = vi.fn();
const env = { ...process.env };

beforeEach(() => {
  generateContent.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  process.env.GEMINI_API_KEY = 'gemini-test';
  process.env.DEEPSEEK_API_KEY = 'deepseek-test';
  delete process.env.GEMINI_FAST_MODEL;
  delete process.env.GEMINI_DETAILED_MODEL;
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.env = { ...env };
});

const deepseekOk = (content: string) =>
  ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }), text: async () => '' }) as Response;

describe('model selection', () => {
  it('uses GEMINI_FAST_MODEL for fast + lightning and GEMINI_DETAILED_MODEL for detailed', () => {
    expect(geminiModelFor('fast')).toBe(DEFAULT_GEMINI_FAST_MODEL);
    process.env.GEMINI_FAST_MODEL = 'fast-x';
    process.env.GEMINI_DETAILED_MODEL = 'detailed-y';
    expect(geminiModelFor('fast')).toBe('fast-x');
    expect(geminiModelFor('lightning')).toBe('fast-x');
    expect(geminiModelFor('detailed')).toBe('detailed-y');
  });
});

describe('Gemini → DeepSeek fallback', () => {
  it('returns Gemini output (engine gemini) and never calls DeepSeek on success', async () => {
    generateContent.mockResolvedValue({ text: '{"ok":true}', candidates: [] });
    const out = await generateWithFallback({ images: ['data:image/jpeg;base64,AAAA'], prompt: 'p', mode: 'fast' });
    expect(out).toMatchObject({ text: '{"ok":true}', engine: 'gemini', model: DEFAULT_GEMINI_FAST_MODEL });
    expect(fetchMock).not.toHaveBeenCalled();
    const req = generateContent.mock.calls[0][0];
    expect(req.contents[0].parts[0]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } });
    expect(req.config.tools).toBeUndefined();
  });

  it('enables native Google Search grounding when requested and returns grounding sources', async () => {
    process.env.GEMINI_DETAILED_MODEL = 'detailed-y';
    generateContent.mockResolvedValue({
      text: '{}',
      candidates: [{ groundingMetadata: { groundingChunks: [
        { web: { uri: 'https://a.example', title: 'A' } },
        { web: { uri: 'https://a.example', title: 'A dup' } },
        { web: { uri: 'https://b.example' } },
      ] } }],
    });
    const out = await generateWithFallback({ images: [], prompt: 'p', mode: 'detailed', grounded: true });
    const req = generateContent.mock.calls[0][0];
    expect(req.model).toBe('detailed-y');
    expect(req.config.tools).toEqual([{ googleSearch: {} }]);
    expect(out.groundingSources).toEqual([
      { title: 'A', url: 'https://a.example' },
      { title: 'https://b.example', url: 'https://b.example' },
    ]);
  });

  it('silently falls back to DeepSeek when Gemini throws (engine deepseek)', async () => {
    generateContent.mockRejectedValue(new Error('429 quota'));
    fetchMock.mockResolvedValue(deepseekOk('{"from":"deepseek"}'));
    const out = await generateWithFallback({ images: [], prompt: 'p', mode: 'fast' });
    expect(out.engine).toBe('deepseek');
    expect(out.text).toBe('{"from":"deepseek"}');
    expect(fetchMock).toHaveBeenCalledWith('https://api.deepseek.com/chat/completions', expect.objectContaining({ method: 'POST' }));
  });

  it('falls back when Gemini returns an empty response or no key is configured', async () => {
    generateContent.mockResolvedValue({ text: '   ' });
    fetchMock.mockResolvedValue(deepseekOk('{}'));
    expect((await generateWithFallback({ images: [], prompt: 'p', mode: 'fast' })).engine).toBe('deepseek');

    delete process.env.GEMINI_API_KEY;
    expect((await generateWithFallback({ images: [], prompt: 'p', mode: 'fast' })).engine).toBe('deepseek');
  });

  it('throws a combined error when both engines fail', async () => {
    generateContent.mockRejectedValue(new Error('gemini down'));
    fetchMock.mockResolvedValue({ ok: false, status: 503, text: async () => 'busy' } as Response);
    await expect(generateWithFallback({ images: [], prompt: 'p', mode: 'fast' })).rejects.toThrow(
      /Gemini: gemini down; DeepSeek: DeepSeek API error \(503\)/
    );
  });

  it('marks a multi-pass job deepseek if any pass fell back', () => {
    expect(combineEngines(['gemini', 'gemini'])).toBe('gemini');
    expect(combineEngines(['gemini', 'deepseek'])).toBe('deepseek');
  });
});
