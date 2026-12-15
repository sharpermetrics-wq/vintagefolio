import { NextResponse, type NextRequest } from 'next/server';
import { DEMO_LEDGER_ID, isDemoMode } from '@/lib/demo-mode';
import { getDemoFile, putDemoFile } from '@/lib/demo-store';

export const dynamic = 'force-dynamic';

/** Local Demo Mode object store: PUT uploads and GET reads workspace-scoped photo bytes. */
export async function GET(request: NextRequest) {
  if (!isDemoMode()) return new NextResponse('Not found', { status: 404 });
  const key = request.nextUrl.searchParams.get('key') ?? '';
  if (!key.startsWith(`${DEMO_LEDGER_ID}/`)) return new NextResponse('Forbidden', { status: 403 });
  const file = getDemoFile(key);
  if (!file) return new NextResponse('Not found', { status: 404 });
  return new NextResponse(new Uint8Array(file.buf), {
    status: 200,
    headers: {
      'Content-Type': file.type,
      'Cache-Control': 'private, max-age=3600',
      'Content-Length': String(file.buf.length),
    },
  });
}

export async function PUT(request: NextRequest) {
  if (!isDemoMode()) return new NextResponse('Not found', { status: 404 });
  const key = request.nextUrl.searchParams.get('key') ?? '';
  if (!key.startsWith(`${DEMO_LEDGER_ID}/`)) return new NextResponse('Forbidden', { status: 403 });
  const type = request.headers.get('content-type') || 'application/octet-stream';
  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.length === 0) return new NextResponse('Empty body', { status: 400 });
  putDemoFile(key, buf, type);
  return NextResponse.json({ ok: true, key });
}
