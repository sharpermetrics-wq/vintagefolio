import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getRouteSession } from '@/lib/auth-server';
import { getStorage, isLedgerKey } from '@/lib/storage';

const requestSchema = z.object({ paths: z.array(z.string().min(1).max(512)).min(1).max(200) });

/**
 * Deletes orphaned upload objects (e.g. a cancelled draft's photos) on R2 or Supabase.
 * Only keys inside the caller's workspace, and never an object a live photo row still uses.
 */
export async function POST(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { ledgerId } = session;

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid paths payload' }, { status: 400 });
  const paths = Array.from(new Set(parsed.data.paths));
  if (paths.some((p) => !isLedgerKey(ledgerId, p))) {
    return NextResponse.json({ error: 'Forbidden path prefix' }, { status: 403 });
  }

  const supabase = await createClient();
  const [byPath, byThumb, staged, stagedThumb] = await Promise.all([
    supabase.from('item_photos').select('id').eq('ledger_id', ledgerId).is('deleted_at', null).in('storage_path', paths).limit(1),
    supabase.from('item_photos').select('id').eq('ledger_id', ledgerId).is('deleted_at', null).in('thumb_path', paths).limit(1),
    supabase.from('staged_photos').select('id').eq('ledger_id', ledgerId).is('deleted_at', null).in('storage_path', paths).limit(1),
    supabase.from('staged_photos').select('id').eq('ledger_id', ledgerId).is('deleted_at', null).in('thumb_path', paths).limit(1),
  ]);
  const lookups = [byPath, byThumb, staged, stagedThumb];
  if (lookups.some((r) => r.error)) return NextResponse.json({ error: 'Could not verify photos' }, { status: 500 });
  if (lookups.some((r) => (r.data ?? []).length > 0)) {
    return NextResponse.json({ error: 'Photo is still in use' }, { status: 409 });
  }

  try {
    await getStorage(ledgerId, supabase).deleteObjects(paths);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('photo delete failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Could not delete photos' }, { status: 500 });
  }
}
