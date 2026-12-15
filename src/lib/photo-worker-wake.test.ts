import { afterEach, describe, expect, it, vi } from 'vitest';
import { WAKE_TIMEOUT_MS, wakePhotoWorker } from './photo-worker-wake';

const env = (over: Record<string, string | undefined>) => ({ ...over }) as unknown as NodeJS.ProcessEnv;

afterEach(() => vi.restoreAllMocks());

describe('wakePhotoWorker', () => {
  it('POSTs /wake with the bearer secret and a 3s abort signal', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202 }));
    const ok = await wakePhotoWorker(env({ PHOTO_WORKER_URL: 'https://worker.example/', PHOTO_WORKER_SECRET: 's3cret' }), fetchImpl);
    expect(ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://worker.example/wake');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer s3cret' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(WAKE_TIMEOUT_MS).toBe(3000);
  });

  it('is skipped entirely when the worker env is not set', async () => {
    const fetchImpl = vi.fn();
    expect(await wakePhotoWorker(env({ PHOTO_WORKER_URL: 'https://w' }), fetchImpl)).toBe(false);
    expect(await wakePhotoWorker(env({ PHOTO_WORKER_SECRET: 'x' }), fetchImpl)).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('swallows network errors and timeouts (logged, never thrown)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => { throw new DOMException('timed out', 'TimeoutError'); });
    await expect(wakePhotoWorker(env({ PHOTO_WORKER_URL: 'https://w', PHOTO_WORKER_SECRET: 'x' }), fetchImpl)).resolves.toBe(false);
    expect(warn).toHaveBeenCalled();
  });

  it('reports a rejected bearer (401) as not woken without throwing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => new Response(null, { status: 401 }));
    await expect(wakePhotoWorker(env({ PHOTO_WORKER_URL: 'https://w', PHOTO_WORKER_SECRET: 'bad' }), fetchImpl)).resolves.toBe(false);
  });
});
