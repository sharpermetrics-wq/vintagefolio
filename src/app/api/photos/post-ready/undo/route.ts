import { type NextRequest } from 'next/server';
import { photoJson, postReadyContext } from '@/lib/post-ready-server';

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const ctx = await postReadyContext(body?.itemId);
  if (ctx.response) return ctx.response;
  const { error } = await ctx.db.rpc('undo_post_ready_photos', { p_item_id: ctx.item.id });
  if (error?.code === '55P03') return photoJson({ error: 'Photos are still being made post-ready' }, 409);
  if (error?.code === 'P0002') return photoJson({ error: 'Item not found' }, 404);
  if (error) return photoJson({ error: 'Could not undo post-ready photos' }, 500);
  return photoJson({ ok: true });
}
