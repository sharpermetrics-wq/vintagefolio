import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getRouteSession } from '@/lib/auth-server';
import { OUT_OF_SCAN_CREDITS } from '@/lib/research-server';

/**
 * Creates research/sourcing job rows (status 'queued'). The browser then calls
 * /api/research/run for each job, which meters a scan credit and runs the AI in-route.
 */

const researchEnqueueSchema = z.object({
  kind: z.literal('research').optional(),
  itemIds: z.array(z.string().uuid()).min(1).max(50),
  mode: z.enum(['fast', 'detailed']).default('fast'),
});

const sourcingEnqueueSchema = z.object({
  kind: z.literal('sourcing'),
  query: z.string().max(400).optional(),
  imageDataUrls: z.array(z.string()).max(4).default([]),
});

const enqueueSchema = z.union([sourcingEnqueueSchema, researchEnqueueSchema]);

export async function POST(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { user, ledgerId, ledger } = session;

  const body = await request.json().catch(() => null);
  const parsed = enqueueSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid research request' }, { status: 400 });
  }

  // Fast UX check; the authoritative debit is consume_ledger_credit in /api/research/run.
  if (ledger.scan_credits < 1) {
    return NextResponse.json(
      { error: OUT_OF_SCAN_CREDITS, code: 'out_of_credits', scanCredits: 0 },
      { status: 402 }
    );
  }

  const supabase = await createClient();
  let rows: Record<string, unknown>[];

  if (parsed.data.kind === 'sourcing') {
    const query = parsed.data.query?.trim() || undefined;
    const imageDataUrls = parsed.data.imageDataUrls.filter((u) => u.startsWith('data:image/'));
    if (!query && imageDataUrls.length === 0) {
      return NextResponse.json({ error: 'Provide at least one photo or a search query' }, { status: 400 });
    }
    rows = [
      {
        ledger_id: ledgerId,
        item_id: null,
        kind: 'sourcing',
        mode: 'lightning',
        status: 'queued',
        payload: { query: query ?? null, imageDataUrls },
        created_by: user.email,
      },
    ];
  } else {
    const uniqueItemIds = Array.from(new Set(parsed.data.itemIds));
    const { data: validItems, error: itemsErr } = await supabase
      .from('items')
      .select('id')
      .in('id', uniqueItemIds)
      .eq('ledger_id', ledgerId)
      .is('deleted_at', null);
    if (itemsErr || !validItems || validItems.length === 0) {
      return NextResponse.json({ error: 'No matching items found' }, { status: 404 });
    }
    const mode = parsed.data.mode;
    rows = validItems.map((i) => ({
      ledger_id: ledgerId,
      item_id: i.id,
      kind: 'research',
      mode,
      status: 'queued',
      created_by: user.email,
    }));
  }

  const { data: jobs, error: insertErr } = await supabase.from('research_jobs').insert(rows).select('*');
  if (insertErr || !jobs) {
    return NextResponse.json({ error: insertErr?.message ?? 'Failed to queue research job' }, { status: 500 });
  }

  return NextResponse.json({ jobs });
}
