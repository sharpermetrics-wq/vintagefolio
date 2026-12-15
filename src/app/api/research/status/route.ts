import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getRouteSession } from '@/lib/auth-server';

export async function GET(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const jobIdsParam = request.nextUrl.searchParams.get('jobIds');
  const itemIdParam = request.nextUrl.searchParams.get('itemId');

  const supabase = await createClient();
  let query = supabase
    .from('research_jobs')
    .select('*')
    .eq('ledger_id', session.ledgerId)
    .order('created_at', { ascending: false });

  if (jobIdsParam) {
    const ids = jobIdsParam.split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) return NextResponse.json({ jobs: [] });
    query = query.in('id', ids);
  } else if (itemIdParam) {
    query = query.eq('item_id', itemIdParam).limit(5);
  } else {
    return NextResponse.json({ error: 'Provide jobIds or itemId' }, { status: 400 });
  }

  const { data: jobs, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ jobs: jobs ?? [] });
}
