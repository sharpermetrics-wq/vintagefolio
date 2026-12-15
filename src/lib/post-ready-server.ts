import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import type { ItemPhoto } from '@/lib/types';
import { attachSignedUrls } from '@/lib/photo-urls';

export const photoJobId = z.string().uuid();
export const photoJson = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function postReadyContext(itemId: unknown) {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return { response: photoJson({ error: 'Unauthorized' }, 401) };
  const parsed = photoJobId.safeParse(itemId);
  if (!parsed.success) return { response: photoJson({ error: 'Invalid item ID' }, 400) };
  const { data: item, error } = await db.from('items').select('id,ledger_id')
    .eq('id', parsed.data).is('deleted_at', null).maybeSingle();
  if (error) return { response: photoJson({ error: 'Photos unavailable' }, 500) };
  if (!item) return { response: photoJson({ error: 'Item not found' }, 404) };
  return { db, item };
}

export async function postReadyGallery(db: Awaited<ReturnType<typeof createClient>>, item: { id: string; ledger_id: string }) {
  const { data, error } = await db.from('item_photos').select('*').eq('item_id', item.id)
    .eq('ledger_id', item.ledger_id).is('deleted_at', null)
    .order('sort_order').order('created_at').order('id');
  if (error) throw error;
  const photos = (data ?? []) as ItemPhoto[];
  if (!photos.length) return photos;
  return attachSignedUrls(db, item.ledger_id, photos);
}
