import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorage } from '@/lib/storage';
import { getRouteSession } from '@/lib/auth-server';
import { isDemoMode } from '@/lib/demo-mode';
import { runDemoListingJob } from '@/lib/demo-jobs';
import { finishResearchJob, finishResearchJobOrThrow, resizeImageBufferForAI } from '@/lib/research-server';
import { generateWithFallback } from '@/lib/ai-engine';
import { buildListingPrompt, parseListingResult } from '@/lib/prompts/listings';
import { AI_PHOTO_FIELDS, downloadPhotosForAI, photosForAI } from '@/lib/ai-photos';
import { toWorkspaceContext } from '@/lib/workspace';
import type { InventoryItem, ListingDrafts, ListingPlatformKey, ListingTone, ResearchEngine, ResearchJob } from '@/lib/types';

/** Generates listing copy for an existing item in this Vercel function. Free: no scan credit. */
export const maxDuration = 60;

const runSchema = z.object({ jobId: z.string().uuid() });

export async function POST(request: NextRequest) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { user, ledgerId } = session;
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

  // Ownership is proven with the session client before any service-role call.
  const job = await loadJob();
  if (!job || job.ledger_id !== ledgerId || job.kind !== 'listing') {
    return NextResponse.json({ error: 'Listing job not found' }, { status: 404 });
  }
  if (job.status !== 'queued') return NextResponse.json({ job, claimed: false });

  if (isDemoMode()) {
    const outcome = await runDemoListingJob(job.id, ledgerId, workspace);
    return NextResponse.json(outcome.body, { status: outcome.status });
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Listing generation is not configured on this server' }, { status: 503 });
  }

  const { data: claimedRows, error: claimErr } = await admin.rpc('claim_research_job', {
    p_job_id: job.id,
    p_engine: 'gemini',
  });
  const claimed = Array.isArray(claimedRows) ? (claimedRows[0] as ResearchJob | undefined) : undefined;
  if (claimErr || !claimed || claimed.ledger_id !== ledgerId || !claimed.item_id) {
    return NextResponse.json({ job: (await loadJob()) ?? job, claimed: false });
  }

  let engine: ResearchEngine | null = null;
  try {
    const [{ data: itemData, error: itemErr }, { data: photoRows, error: photosErr }] = await Promise.all([
      supabase
        .from('items')
        .select('*')
        .eq('id', claimed.item_id)
        .eq('ledger_id', ledgerId)
        .eq('is_draft', false)
        .is('deleted_at', null)
        .single(),
      // No limit: the visible-photo rule needs every row to know which originals were replaced.
      supabase
        .from('item_photos')
        .select(AI_PHOTO_FIELDS)
        .eq('item_id', claimed.item_id)
        .eq('ledger_id', ledgerId)
        .is('deleted_at', null)
        .order('is_cover', { ascending: false })
        .order('sort_order', { ascending: true }),
    ]);
    if (itemErr || !itemData) throw new Error('Item not found');
    if (photosErr) throw new Error(`Failed to load item photos: ${photosErr.message}`);

    const item = itemData as InventoryItem;
    const images = await downloadPhotosForAI(getStorage(ledgerId, supabase), ledgerId, photosForAI(photoRows), resizeImageBufferForAI);

    const payload = (claimed.payload ?? {}) as { tone?: ListingTone; platform?: 'all' | ListingPlatformKey };
    const tone: ListingTone = payload.tone ?? 'warm';
    const platform = payload.platform ?? 'all';
    const platforms: ListingPlatformKey[] = platform === 'all' ? ['marketplace', 'ebay', 'etsy'] : [platform];

    const prompt = buildListingPrompt(
      {
        title: item.title || '',
        description: item.description || '',
        conditionNotes: item.condition_notes || '',
        aesthetic: item.assigned_aesthetic || 'Classic Vintage',
        askingPrice: item.asking_price ?? null,
        estimatedPrice: item.analysis_estimated_price || '',
        background: item.analysis_background || '',
        recommendedPlatform: item.analysis_recommended_platform || '',
        platforms,
        tone,
      },
      images.length,
      workspace
    );

    const ai = await generateWithFallback({ images, prompt, mode: 'fast' });
    engine = ai.engine;
    const mergedDrafts: ListingDrafts = {
      ...((item.listing_drafts ?? {}) as ListingDrafts),
      ...parseListingResult(ai.text, platforms),
      tone,
      generated_at: new Date().toISOString(),
      engine: ai.engine,
      model_used: ai.model,
    };

    // Finish the job FIRST; only a real transition may write drafts or return them.
    await finishResearchJobOrThrow(admin, claimed.id, mergedDrafts, ai.engine);
    const { error: updateErr } = await supabase
      .from('items')
      .update({ listing_drafts: mergedDrafts, updated_by: user.email })
      .eq('id', item.id)
      .eq('ledger_id', ledgerId);
    if (updateErr) {
      // The job already reads 'done'; report the save failure honestly instead of returning drafts.
      return NextResponse.json(
        { job: (await loadJob()) ?? claimed, claimed: true, error: `Failed to save listing drafts: ${updateErr.message}` },
        { status: 500 }
      );
    }
    return NextResponse.json({ job: (await loadJob()) ?? claimed, drafts: mergedDrafts, claimed: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Listing generation failed';
    await finishResearchJob(admin, claimed.id, { ok: false, error: message, engine }).catch((finishErr) =>
      console.error('Marking listing job failed did not save:', finishErr instanceof Error ? finishErr.message : finishErr)
    );
    return NextResponse.json({ job: (await loadJob()) ?? claimed, claimed: true, error: message }, { status: 500 });
  }
}
