/**
 * Nudge the Railway photo worker so it drains queued enhance jobs now instead of waiting
 * for its slow fallback sweep. Fire-and-forget: never throws, never blocks the response
 * for more than the 3s timeout, and is a no-op when the worker env is not configured.
 */
export const WAKE_TIMEOUT_MS = 3000;

export async function wakePhotoWorker(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const base = env.PHOTO_WORKER_URL?.trim();
  const secret = env.PHOTO_WORKER_SECRET?.trim();
  if (!base || !secret) return false;
  try {
    const res = await fetchImpl(`${base.replace(/\/+$/, '')}/wake`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(WAKE_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok) console.warn(`Photo worker wake returned ${res.status}`);
    return res.ok;
  } catch (err) {
    console.warn('Photo worker wake failed:', err instanceof Error ? err.message : err);
    return false;
  }
}
