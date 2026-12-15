import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getRouteSession } from '@/lib/auth-server';
import { DEFAULT_READ_EXPIRY_SEC, getStorage, isLedgerKey } from '@/lib/storage';

const requestSchema = z.object({
  paths: z.array(z.string().min(1).max(512)).max(200),
});

/** Batched signed read URLs for objects inside the caller's workspace (R2 or Supabase). */
export async function POST(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { ledgerId } = session;

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid paths payload' }, { status: 400 });

  if (parsed.data.paths.some((p) => !isLedgerKey(ledgerId, p))) {
    return NextResponse.json({ error: 'Forbidden path prefix' }, { status: 403 });
  }
  if (parsed.data.paths.length === 0) return NextResponse.json({ urls: {}, expiresAt: null });

  const expiresAt = new Date(Date.now() + DEFAULT_READ_EXPIRY_SEC * 1000).toISOString();
  try {
    const storage = getStorage(ledgerId, await createClient());
    const urls = await storage.createSignedReadUrls(parsed.data.paths, DEFAULT_READ_EXPIRY_SEC);
    return NextResponse.json({ urls, expiresAt }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('signed-urls failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Failed to sign photo URLs' }, { status: 500 });
  }
}
