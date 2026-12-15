import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getRouteSession } from '@/lib/auth-server';
import { isDemoMode } from '@/lib/demo-mode';
import { undoDemoCover } from '@/lib/demo-jobs';

/** Undo an AI cover: soft-deletes it and restores the previous cover (session client; member-checked in SQL). */
const requestSchema = z.object({ itemId: z.string().uuid(), photoId: z.string().uuid() });

export async function POST(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid undo request' }, { status: 400 });

  if (isDemoMode()) {
    const ok = await undoDemoCover(session.ledgerId, parsed.data.itemId, parsed.data.photoId);
    if (!ok) return NextResponse.json({ error: 'Cover not found' }, { status: 404 });
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const supabase = await createClient();
  const { data: photo } = await supabase
    .from('item_photos')
    .select('id')
    .eq('id', parsed.data.photoId)
    .eq('item_id', parsed.data.itemId)
    .eq('ledger_id', session.ledgerId)
    .maybeSingle();
  if (!photo) return NextResponse.json({ error: 'Cover not found' }, { status: 404 });

  const { error } = await supabase.rpc('undo_cover_photo', {
    p_item_id: parsed.data.itemId,
    p_photo_id: parsed.data.photoId,
  });
  if (error?.code === 'P0002') return NextResponse.json({ error: 'Item not found' }, { status: 404 });
  if (error) return NextResponse.json({ error: 'Could not undo the cover' }, { status: 500 });
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
