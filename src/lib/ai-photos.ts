import { visiblePhotos, type PhotoLike } from './visible-photos';

/** How many photos the server-side AI readers send to the model. */
export const AI_PHOTO_LIMIT = 4;

/** Columns needed to apply the visible-photo rule, plus what readers download. */
export const AI_PHOTO_FIELDS =
  'id, storage_path, kind, background, source_photo_id, is_cover, sort_order, deleted_at';

export interface AiPhoto extends PhotoLike {
  storage_path: string;
  sort_order: number;
}

/**
 * The photos an AI reader may look at: exactly what the item page shows.
 * A live post-ready copy hides its live original (see lib/visible-photos.ts), so
 * the reader never analyses a photo the family cannot see.
 */
export function photosForAI<T extends AiPhoto>(
  rows: readonly T[] | null | undefined,
  limit: number = AI_PHOTO_LIMIT,
): T[] {
  return visiblePhotos(rows ?? []).slice(0, limit);
}

/** Anything that can read an object inside the caller's workspace (see lib/storage.ts). */
export interface PhotoDownloader {
  downloadBuffer(key: string): Promise<Buffer>;
}

/**
 * Download an item's visible full-res photos (only objects inside the caller's workspace
 * folder) and convert each with `toDataUrl`. Unreadable photos are skipped.
 */
export async function downloadPhotosForAI(
  storage: PhotoDownloader,
  ledgerId: string,
  photos: readonly AiPhoto[],
  toDataUrl: (buf: Buffer) => Promise<string>,
): Promise<string[]> {
  const urls: string[] = [];
  for (const p of photos) {
    if (!p.storage_path || !p.storage_path.startsWith(`${ledgerId}/`)) continue;
    const buf = await storage.downloadBuffer(p.storage_path).catch(() => null);
    if (!buf) continue;
    urls.push(await toDataUrl(buf));
  }
  return urls;
}
