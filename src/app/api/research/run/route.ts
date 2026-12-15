import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorage } from '@/lib/storage';
import { getRouteSession } from '@/lib/auth-server';
import { isDemoMode } from '@/lib/demo-mode';
import { runDemoResearchJob } from '@/lib/demo-jobs';
import {
  OUT_OF_SCAN_CREDITS,
  finishResearchJobOrThrow,
  persistResearchSuccess,
  resizeImageBufferForAI,
  runMeteredScanJob,
  runResearch,
  runSourcing,
} from '@/lib/research-server';
import { AI_PHOTO_FIELDS, downloadPhotosForAI, photosForAI } from '@/lib/ai-photos';
import { toWorkspaceContext } from '@/lib/workspace';
import type { ResearchJob, ResearchResult, SourcingResult } from '@/lib/types';

/** Runs one queued research/sourcing job in this Vercel function (Gemini, DeepSeek fallback). */
export const maxDuration = 60;

const runSchema = z.object({ jobId: z.string().uuid() });

export async function POST(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { ledgerId } = session;
  const workspace = toWorkspaceContext(session.ledger);

  const parsed = runSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid jobId' }, { status: 400 });

  const supabase = await createClient();
  const loadJob = async (): Promise<ResearchJob | null> => {
    const { data } = await supabase
      .from('research_jobs')
      .select('*')
      .eq('id', parsed.data.jobId)
      .eq('ledger_id', ledgerId)
      .maybeSingle();
    return (data as ResearchJob | null) ?? null;
  };

  // Ownership: the session client (RLS + ledger filter) must see this job before any
  // service-role call touches it.
  const job = await loadJob();
  if (!job || job.ledger_id !== ledgerId || (job.kind !== 'research' && job.kind !== 'sourcing')) {
    return NextResponse.json({ error: 'Research job not found' }, { status: 404 });
  }
  if (job.status !== 'queued') return NextResponse.json({ job, claimed: false });

  if (isDemoMode()) {
    const outcome = await runDemoResearchJob(job.id, ledgerId, workspace);
    return NextResponse.json(outcome.body, { status: outcome.status });
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Research is not configured on this server' }, { status: 503 });
  }

  const outcome = await runMeteredScanJob<ResearchResult | SourcingResult>({
    supabase,
    admin,
    ledgerId,
    jobId: job.id,
    execute: async () => {
      if (job.kind === 'sourcing') {
        const payload = (job.payload ?? {}) as { query?: string | null; imageDataUrls?: unknown };
        const images = Array.isArray(payload.imageDataUrls)
          ? payload.imageDataUrls.filter((u): u is string => typeof u === 'string' && u.startsWith('data:image/'))
          : [];
        const result = await runSourcing(images, payload.query ?? undefined, workspace);
        return { result, engine: result.engine };
      }
      if (!job.item_id) throw new Error('Research job is missing item_id');
      // Same photos the item page shows (post-ready copies hide their originals).
      const { data: photoRows, error: photosErr } = await supabase
        .from('item_photos')
        .select(AI_PHOTO_FIELDS)
        .eq('item_id', job.item_id)
        .eq('ledger_id', ledgerId)
        .is('deleted_at', null)
        .order('sort_order', { ascending: true });
      if (photosErr) throw new Error(`Failed to load item photos: ${photosErr.message}`);
      const images = await downloadPhotosForAI(getStorage(ledgerId, supabase), ledgerId, photosForAI(photoRows), resizeImageBufferForAI);
      if (images.length === 0) throw new Error('Add at least one photo before running research.');
      const result = await runResearch(images, job.mode, workspace);
      return { result, engine: result.engine };
    },
    persist: async (result, engine) => {
      if (job.kind === 'sourcing') {
        await finishResearchJobOrThrow(admin, job.id, result, engine);
      } else {
        await persistResearchSuccess({ supabase, admin }, job, result as ResearchResult, workspace);
      }
    },
  });

  if (outcome.status === 'out_of_credits') {
    return NextResponse.json(
      { error: OUT_OF_SCAN_CREDITS, code: 'out_of_credits', scanCredits: 0, job: await loadJob() },
      { status: 402 }
    );
  }

  const latest = (await loadJob()) ?? job;
  if (outcome.status === 'not_claimed') return NextResponse.json({ job: latest, claimed: false });
  if (outcome.status === 'failed') {
    return NextResponse.json(
      { job: latest, claimed: true, error: outcome.error, refunded: outcome.refunded },
      { status: 500 }
    );
  }
  return NextResponse.json({ job: latest, claimed: true });
}
