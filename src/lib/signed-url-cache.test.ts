import { describe, expect, it, vi } from 'vitest';
import { REFRESH_MARGIN_MS, createSignedUrlCache } from './signed-url-cache';

describe('signed URL cache', () => {
  it('reuses URLs until ~5 minutes before expiry, then re-signs', async () => {
    let now = 1_000_000;
    const fetcher = vi.fn(async (paths: string[]) => ({
      urls: Object.fromEntries(paths.map((p) => [p, `${p}@${now}`])),
      expiresAt: new Date(now + 60 * 60 * 1000).toISOString(),
    }));
    const cache = createSignedUrlCache(fetcher, () => now);
    expect(await cache.get(['l/a.jpg', 'l/b.jpg'])).toEqual({ 'l/a.jpg': 'l/a.jpg@1000000', 'l/b.jpg': 'l/b.jpg@1000000' });
    now += 50 * 60 * 1000; // 50 min later: still fresh
    await cache.get(['l/a.jpg']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += 10 * 60 * 1000 - REFRESH_MARGIN_MS + 1; // inside the 5-minute margin
    const again = await cache.get(['l/a.jpg']);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][0]).toEqual(['l/a.jpg']);
    expect(again['l/a.jpg']).toBe(`l/a.jpg@${now}`);
  });

  it('de-duplicates concurrent requests for the same paths', async () => {
    const fetcher = vi.fn(async (paths: string[]) => ({ urls: Object.fromEntries(paths.map((p) => [p, `u:${p}`])) }));
    const cache = createSignedUrlCache(fetcher);
    await Promise.all([cache.get(['l/a.jpg']), cache.get(['l/a.jpg', null, undefined])]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('never throws when signing fails', async () => {
    const cache = createSignedUrlCache(async () => { throw new Error('offline'); });
    expect(await cache.get(['l/a.jpg'])).toEqual({});
  });
});
