import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Browser photo uploads that work identically on R2 and Supabase Storage:
 * ask /api/photos/upload-url for presigned PUTs (full-res + 400px thumbnail), PUT the
 * bytes straight to storage, then register the row with both paths.
 */

export const THUMB_MAX_EDGE = 400;
export const THUMB_WEBP_QUALITY = 0.78;

export interface EncodedImage {
  blob: Blob;
  contentType: 'image/webp' | 'image/jpeg';
}

interface PresignedPut {
  key: string;
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
}

export interface UploadedPhotoPaths {
  path: string;
  thumbPath: string | null;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

/**
 * 400px max-edge thumbnail: WebP q0.78, JPEG fallback where the canvas cannot encode
 * WebP (Safari < 17 silently returns PNG for unsupported types).
 */
export async function createThumbnail(source: Blob, maxEdge = THUMB_MAX_EDGE): Promise<EncodedImage> {
  const bitmap = await createImageBitmap(source);
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D canvas context for thumbnail.');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const webp = await canvasToBlob(canvas, 'image/webp', THUMB_WEBP_QUALITY);
    if (webp && webp.type === 'image/webp') return { blob: webp, contentType: 'image/webp' };
    const jpeg = await canvasToBlob(canvas, 'image/jpeg', 0.8);
    if (!jpeg) throw new Error('Thumbnail encoding failed.');
    return { blob: jpeg, contentType: 'image/jpeg' };
  } finally {
    bitmap.close();
  }
}

async function putObject(target: PresignedPut, body: Blob): Promise<void> {
  const res = await fetch(target.url, { method: 'PUT', headers: target.headers, body });
  if (!res.ok) throw new Error(`Photo upload failed (${res.status})`);
}

/**
 * Upload a full-res JPEG (+ its thumbnail, when one could be made) for an item or the
 * staging inbox. Returns both storage keys; both are confined to `${ledgerId}/`.
 */
export async function uploadPhotoObjects(
  ledgerId: string,
  target: { itemId: string } | { scope: 'staging' },
  blob: Blob
): Promise<UploadedPhotoPaths> {
  const thumb = await createThumbnail(blob).catch(() => null);
  const res = await fetch('/api/photos/upload-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...target,
      file: { contentType: 'image/jpeg', size: blob.size },
      ...(thumb ? { thumb: { contentType: thumb.contentType, size: thumb.blob.size } } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    path?: string;
    thumbPath?: string | null;
    upload?: PresignedPut;
    thumbUpload?: PresignedPut | null;
  };
  if (!res.ok || !data.path || !data.upload) throw new Error(data.error || 'Failed to get upload URL');
  // Storage only accepts objects under the caller's own workspace folder.
  const inside = (p: string | null | undefined) => !p || (Boolean(ledgerId) && p.startsWith(`${ledgerId}/`));
  if (!inside(data.path) || !inside(data.thumbPath)) throw new Error('Upload path is outside this workspace');

  const thumbTarget = thumb && data.thumbUpload && data.thumbPath ? data.thumbUpload : null;
  const [fullResult, thumbResult] = await Promise.allSettled([
    putObject(data.upload, blob),
    thumbTarget && thumb ? putObject(thumbTarget, thumb.blob) : Promise.resolve(),
  ]);
  if (fullResult.status === 'rejected') {
    if (thumbTarget && thumbResult.status === 'fulfilled') await deletePhotoObjects([data.thumbPath]);
    throw fullResult.reason;
  }
  // A failed thumbnail never fails the upload; grids fall back to the full-res image.
  const thumbPath = thumbTarget && thumbResult.status === 'fulfilled' ? (data.thumbPath ?? null) : null;
  return { path: data.path, thumbPath };
}

/** Best-effort removal of orphaned objects (R2 or Supabase) via the server. */
export async function deletePhotoObjects(paths: (string | null | undefined)[]): Promise<void> {
  const keys = Array.from(new Set(paths.filter((p): p is string => Boolean(p))));
  if (keys.length === 0) return;
  await fetch('/api/photos/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths: keys }),
  }).catch(() => undefined);
}

/**
 * Upload one resized JPEG for an item and register its item_photos row (with thumbnail
 * and perceptual hash when available). Returns the full-res storage path.
 */
export async function uploadItemPhoto(
  supabase: SupabaseClient,
  ledgerId: string,
  itemId: string,
  blob: Blob,
  opts: { sortOrder: number; isCover: boolean; dhash: string | null }
): Promise<string> {
  const { path, thumbPath } = await uploadPhotoObjects(ledgerId, { itemId }, blob);
  const { error: photoRowError } = await supabase.from('item_photos').insert({
    item_id: itemId,
    ledger_id: ledgerId,
    storage_path: path,
    thumb_path: thumbPath,
    sort_order: opts.sortOrder,
    is_cover: opts.isCover,
    kind: 'original',
    ...(opts.dhash ? { dhash: opts.dhash } : {}),
  });
  if (photoRowError) {
    await deletePhotoObjects([path, thumbPath]);
    throw new Error(photoRowError.message);
  }
  return path;
}
