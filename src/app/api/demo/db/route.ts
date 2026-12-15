import { NextResponse, type NextRequest } from 'next/server';
import { isDemoMode } from '@/lib/demo-mode';
import { executeDemoQuery, executeDemoRpc, type DemoQuery } from '@/lib/demo-store';

export const dynamic = 'force-dynamic';

/** Local Demo Mode database endpoint: executes Supabase-shaped queries in memory. */
export async function POST(request: NextRequest) {
  if (!isDemoMode()) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const body = (await request.json().catch(() => null)) as
    | { kind?: 'query' | 'rpc'; query?: DemoQuery; fn?: string; args?: Record<string, unknown> }
    | null;
  if (!body || (body.kind !== 'query' && body.kind !== 'rpc')) {
    return NextResponse.json({ data: null, error: { message: 'Invalid demo request' } }, { status: 400 });
  }

  if (body.kind === 'query') {
    if (!body.query || typeof body.query.table !== 'string') {
      return NextResponse.json({ data: null, error: { message: 'Invalid demo query' } }, { status: 400 });
    }
    const result = executeDemoQuery(body.query);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (!body.fn) {
    return NextResponse.json({ data: null, error: { message: 'Missing RPC name' } }, { status: 400 });
  }
  const result = executeDemoRpc(body.fn, body.args ?? {});
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
}
