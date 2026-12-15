export interface ResizedImage {
  blob: Blob;
  width: number;
  height: number;
  mimeType: 'image/jpeg';
}

const DEFAULT_MAX_EDGE = 1600;
const DEFAULT_QUALITY = 0.85;

/**
 * Resize an image file client-side to at most `maxEdge` pixels on its longest edge
 * and encode as JPEG. Used before direct signed-URL upload to Supabase Storage
 * so Vercel functions never touch photo bytes and storage stays within Free tier.
 */
export async function resizeImageToJpeg(
  file: File | Blob,
  maxEdge: number = DEFAULT_MAX_EDGE,
  quality: number = DEFAULT_QUALITY
): Promise<ResizedImage> {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    const longEdge = Math.max(width, height);
    const scale = longEdge > maxEdge ? maxEdge / longEdge : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas context for image resize.');
    }

    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Canvas JPEG encoding failed.'));
        },
        'image/jpeg',
        quality
      );
    });

    return {
      blob,
      width: targetW,
      height: targetH,
      mimeType: 'image/jpeg',
    };
  } finally {
    bitmap.close();
  }
}
