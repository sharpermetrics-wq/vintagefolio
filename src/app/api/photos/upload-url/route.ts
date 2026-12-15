import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getRouteSession } from '@/lib/auth-server';
import {
  ALLOWED_UPLOAD_TYPES,
  MAX_UPLOAD_BYTES,
  StorageKeyError,
  getStorage,
  type UploadContentType,
} from '@/lib/storage';

/**
 * Presigned PUT URLs for a full-res photo and (optionally) its 400px thumbnail, under
 * `{ledgerId}/{itemId}/orig-{uuid}` + `thumb-{uuid}` (or `{ledgerId}/staging/...`).
 * Works the same on R2 and Supabase: the browser PUTs the bytes with the returned headers.
 */

const fileSchema = z.object({
  contentType: z.enum(ALLOWED_UPLOAD_TYPES),
  size: z.number().int().positive().max(MAX_UPLOAD_BYTES),
});

const requestSchema = z
  .object({
    itemId: z.string().uuid().optional(),
    scope: z.literal('staging').optional(),
    file: fileSchema,
    thumb: fileSchema.optional(),
  })
  .refine((v) => Boolean(v.itemId) !== Boolean(v.scope), { message: 'Provide itemId or scope' });

const EXT: Record<UploadContentType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function POST(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { ledgerId } = session;

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid upload request' }, { status: 400 });
  const { itemId, file, thumb } = parsed.data;

  const supabase = await createClient();
  let folder: string;
  if (itemId) {
    const { data: item, error } = await supabase
      .from('items')
      .select('id')
      .eq('id', itemId)
      .eq('ledger_id', ledgerId)
      .is('deleted_at', null)
      .maybeSingle();
    if (error || !item) return NextResponse.json({ error: 'Item not found' }, { status: 404 });
    folder = `${ledgerId}/${item.id}`;
  } else {
    folder = `${ledgerId}/staging`;
  }

  const id = crypto.randomUUID();
  const path = `${folder}/orig-${id}.${EXT[file.contentType]}`;
  const thumbPath = thumb ? `${folder}/thumb-${id}.${EXT[thumb.contentType]}` : null;

  try {
    const storage = getStorage(ledgerId, supabase);
    const [upload, thumbUpload] = await Promise.all([
      storage.createSignedUploadUrl(path, file.contentType, undefined, file.size),
      thumb && thumbPath ? storage.createSignedUploadUrl(thumbPath, thumb.contentType, undefined, thumb.size) : null,
    ]);
    return NextResponse.json(
      { path, thumbPath, upload, thumbUpload, photoId: id },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (err instanceof StorageKeyError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error('upload-url failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Failed to create upload URL' }, { status: 500 });
  }
}
