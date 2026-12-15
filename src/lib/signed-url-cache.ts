/**
 * In-memory cache of signed photo URLs for the browser. A URL is reused until ~5 minutes
 * before it expires, so tab switches and re-renders stop re-signing the same objects.
 */

export const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const DEFAULT_TTL_MS = 60 * 60 * 1000;
const BATCH = 200;

interface Entry {
  url: string;
  expiresAt: number;
}

type Fetcher = (paths: string[]) => Promise<{ urls: Record<string, string>; expiresAt?: string | null }>;

const defaultFetcher: Fetcher = async (paths) => {
  const res = await fetch('/api/photos/signed-urls', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
  });
  if (!res.ok) return { urls: {} };
  return (await res.json()) as { urls: Record<string, string>; expiresAt?: string | null };
};

export function createSignedUrlCache(fetcher: Fetcher = defaultFetcher, now: () => number = Date.now) {
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Promise<void>>();

  const fresh = (path: string) => {
    const e = entries.get(path);
    return e && e.expiresAt - REFRESH_MARGIN_MS > now() ? e.url : null;
  };

  async function load(paths: string[]) {
    for (let i = 0; i < paths.length; i += BATCH) {
      const chunk = paths.slice(i, i + BATCH);
      const { urls, expiresAt } = await fetcher(chunk).catch(() => ({ urls: {} as Record<string, string>, expiresAt: null }));
      const parsed = expiresAt ? Date.parse(expiresAt) : NaN;
      const exp = Number.isFinite(parsed) ? parsed : now() + DEFAULT_TTL_MS;
      for (const [path, url] of Object.entries(urls)) entries.set(path, { url, expiresAt: exp });
    }
  }

  return {
    /** Seed with URLs the server already signed (page props); assumes the default 1h TTL. */
    prime(urls: Record<string, string | undefined>, expiresAt?: number) {
      const exp = expiresAt ?? now() + DEFAULT_TTL_MS;
      for (const [path, url] of Object.entries(urls)) if (url && !fresh(path)) entries.set(path, { url, expiresAt: exp });
    },
    peek: fresh,
    async get(paths: (string | null | undefined)[]): Promise<Record<string, string>> {
      const wanted = Array.from(new Set(paths.filter((p): p is string => Boolean(p))));
      const missing = wanted.filter((p) => !fresh(p) && !inflight.has(p));
      if (missing.length > 0) {
        const job = load(missing).finally(() => missing.forEach((p) => inflight.delete(p)));
        missing.forEach((p) => inflight.set(p, job));
      }
      await Promise.all(wanted.map((p) => inflight.get(p)).filter(Boolean));
      const out: Record<string, string> = {};
      for (const p of wanted) {
        const url = fresh(p);
        if (url) out[p] = url;
      }
      return out;
    },
    clear() {
      entries.clear();
    },
  };
}

/** Shared browser-wide cache. */
export const signedUrlCache = createSignedUrlCache();
