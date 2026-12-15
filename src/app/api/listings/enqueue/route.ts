import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getRouteSession } from '@/lib/auth-server';

/** Creates a listing job row; /api/listings/run generates the copy. Listings never cost credits. */

const enqueueSchema = z.object({
  itemId: z.string().uuid(),
  tone: z.enum(['warm', 'collector', 'short']).default('warm'),
  platform: z.enum(['all', 'marketplace', 'ebay', 'etsy']).default('all'),
});

export async function POST(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { user, ledgerId } = session;

  const parsed = enqueueSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid listing request' }, { status: 400 });

  const supabase = await createClient();
  const { data: item, error: itemErr } = await supabase
    .from('items')
    .select('id')
    .eq('id', parsed.data.itemId)
    .eq('ledger_id', ledgerId)
    .eq('is_draft', false)
    .is('deleted_at', null)
    .maybeSingle();
  if (itemErr || !item) return NextResponse.json({ error: 'Item not found' }, { status: 404 });

  const { data: job, error: insertErr } = await supabase
    .from('research_jobs')
    .insert({
      ledger_id: ledgerId,
      item_id: item.id,
      kind: 'listing',
      mode: 'fast',
      status: 'queued',
      payload: { tone: parsed.data.tone, platform: parsed.data.platform },
      created_by: user.email,
    })
    .select('*')
    .single();
  if (insertErr || !job) {
    return NextResponse.json({ error: insertErr?.message ?? 'Failed to queue listing job' }, { status: 500 });
  }

  return NextResponse.json({ job });
}
