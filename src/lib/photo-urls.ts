import type { SupabaseClient } from '@supabase/supabase-js';
import { getStorage, signReadUrlsSafe } from '@/lib/storage';

interface PhotoLike {
  storage_path: string;
  thumb_path?: string | null;
}

/** The object a grid should render: the 400px thumbnail when present, else full-res. */
export function gridPath(p: PhotoLike): string {
  return p.thumb_path || p.storage_path;
}

/**
 * Sign full-res (`signed_url`) and grid (`thumb_url` = thumb_path ?? storage_path) URLs
 * for photo rows in one batch, on whichever storage backend is configured.
 */
export async function attachSignedUrls<T extends PhotoLike>(
  supabase: SupabaseClient,
  ledgerId: string,
  rows: T[]
): Promise<(T & { signed_url?: string; thumb_url?: string })[]> {
  if (rows.length === 0) return [];
  const keys = rows.flatMap((p) => [p.storage_path, p.thumb_path]);
  const signed = await signReadUrlsSafe(getStorage(ledgerId, supabase), keys);
  return rows.map((p) => ({
    ...p,
    signed_url: signed.get(p.storage_path),
    thumb_url: signed.get(gridPath(p)) ?? signed.get(p.storage_path),
  }));
}
