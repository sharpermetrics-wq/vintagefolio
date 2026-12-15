import { dhashFromCanvas } from './dhash';

/**
 * Hash an image Blob in the browser. Call it on the exact JPEG that gets uploaded (the resized,
 * upright blob) so the stored hash describes the same pixels the worker's `hash-photos` backfill
 * would decode. Returns null when the browser cannot decode/draw the image: hashing is best-effort
 * and must never block an upload.
 */
export async function hashImageBlob(blob: Blob): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0);
      return dhashFromCanvas(canvas);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}
