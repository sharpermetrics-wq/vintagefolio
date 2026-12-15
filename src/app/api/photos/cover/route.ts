import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getRouteSession } from '@/lib/auth-server';
import { isDemoMode } from '@/lib/demo-mode';
import { runDemoCoverJob } from '@/lib/demo-jobs';
import { getStorage } from '@/lib/storage';
import { generateCoverImage, normalizeCover } from '@/lib/cover-ai';
import { COVER_PRESETS } from '@/lib/cover-presets';
import { runCoverJob } from '@/lib/cover-studio';
import { attachSignedUrls } from '@/lib/photo-urls';
import type { ItemPhoto } from '@/lib/types';

/** AI Cover Studio: one Gemini background replacement, metered by cover_credits. */
export const maxDuration = 60;

const requestSchema = z.object({
  itemId: z.string().uuid(),
  sourcePhotoId: z.string().uuid(),
  preset: z.enum(COVER_PRESETS),
});

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore });
  const { ledgerId } = session;

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid cover request' }, { status: 400, headers: noStore });

  if (isDemoMode()) {
    const outcome = await runDemoCoverJob(ledgerId, parsed.data);
    return NextResponse.json(outcome.body, { status: outcome.status, headers: noStore });
  }

  const supabase = await createClient();
  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Cover Studio is not configured on this server' }, { status: 503, headers: noStore });
  }

  const outcome = await runCoverJob(
    {
      supabase,
      admin,
      storage: getStorage(ledgerId, supabase),
      ledgerId,
      generate: generateCoverImage,
      normalize: normalizeCover,
    },
    parsed.data
  );
  if (outcome.status !== 200) {
    return NextResponse.json(outcome.body, { status: outcome.status, headers: noStore });
  }

  // Return the new photo (signed) and the remaining balance for the Studio panel.
  const [{ data: photoRow }, { data: ledgerRow }] = await Promise.all([
    supabase.from('item_photos').select('*').eq('id', outcome.body.photoId).eq('ledger_id', ledgerId).maybeSingle(),
    supabase.from('ledgers').select('cover_credits').eq('id', ledgerId).maybeSingle(),
  ]);
  const [photo] = photoRow ? await attachSignedUrls(supabase, ledgerId, [photoRow as ItemPhoto]) : [null];
  return NextResponse.json(
    {
      ...outcome.body,
      photo,
      coverCredits: typeof ledgerRow?.cover_credits === 'number' ? ledgerRow.cover_credits : null,
    },
    { headers: noStore }
  );
}
