import 'server-only';
import { demoDelay, buildDemoListingDrafts, buildDemoResearchResult, buildDemoSourcingResult } from './demo-ai';
import { getDemoFile, getDemoStore, demoPhotoPath, demoSlugFromPath, resolveDemoStorageUrl } from './demo-store';
import { OUT_OF_SCAN_CREDITS } from './research-server';
import type {
  InventoryItem,
  ListingPlatformKey,
  ListingTone,
  ResearchJob,
  ResearchResult,
} from './types';
import type { WorkspaceContext } from './workspace';

function decrementCredit(ledgerId: string, col: 'scan_credits' | 'cover_credits'): void {
  const store = getDemoStore();
  const ledger = store.tables.ledgers.find((l) => l.id === ledgerId);
  if (ledger) ledger[col] = Math.max(0, Number(ledger[col] ?? 0) - 1);
}

export async function runDemoResearchJob(
  jobId: string,
  ledgerId: string,
  workspace: WorkspaceContext
): Promise<
  | { status: 200; body: { job: ResearchJob; claimed: true } }
  | { status: 404 | 402; body: Record<string, unknown> }
  | { status: 200; body: { job: ResearchJob; claimed: false } }
> {
  const store = getDemoStore();
  const job = store.tables.research_jobs.find(
    (j) => j.id === jobId && j.ledger_id === ledgerId
  ) as unknown as ResearchJob | undefined;
  if (!job || (job.kind !== 'research' && job.kind !== 'sourcing')) {
    return { status: 404, body: { error: 'Research job not found' } };
  }
  if (job.status !== 'queued') {
    return { status: 200, body: { job, claimed: false } };
  }
  const ledger = store.tables.ledgers.find((l) => l.id === ledgerId);
  if (!ledger || Number(ledger.scan_credits ?? 0) < 1) {
    return {
      status: 402,
      body: { error: OUT_OF_SCAN_CREDITS, code: 'out_of_credits', scanCredits: 0, job },
    };
  }

  await demoDelay(job.kind === 'sourcing' ? 600 : 700);
  const now = new Date().toISOString();

  if (job.kind === 'sourcing') {
    const payload = (job.payload ?? {}) as { query?: string | null };
    const result = buildDemoSourcingResult(payload.query ?? undefined, workspace);
    Object.assign(job, {
      status: 'done',
      result,
      engine: result.engine,
      mode: 'lightning',
      finished_at: now,
      claimed_at: now,
    });
    decrementCredit(ledgerId, 'scan_credits');
    return { status: 200, body: { job: job as ResearchJob, claimed: true } };
  }

  const item = store.tables.items.find((i) => i.id === job.item_id && i.ledger_id === ledgerId);
  if (!item) return { status: 404, body: { error: 'Item not found' } };

  const result: ResearchResult = buildDemoResearchResult(
    item as unknown as InventoryItem,
    job.mode === 'detailed' ? 'detailed' : 'fast',
    workspace
  );

  Object.assign(item, {
    description: result.description.slice(0, 2000),
    assigned_aesthetic: result.assigned_aesthetic,
    aesthetic_auto: result.assigned_aesthetic,
    analysis_background: result.background ? result.background.slice(0, 5000) : null,
    analysis_estimated_price: result.estimatedPrice ? result.estimatedPrice.slice(0, 200) : null,
    analysis_time_frame: result.timeFrame ? result.timeFrame.slice(0, 200) : null,
    analysis_rating: result.rating,
    analysis_profit_potential: result.profitPotential ? result.profitPotential.slice(0, 2000) : null,
    analysis_recommended_platform: result.recommendedPlatform
      ? result.recommendedPlatform.slice(0, 500)
      : null,
    analysis_under_floor: result.under_floor,
    analysis_engine: result.engine,
    analysis_model_used: result.model_used,
    analysis_mode: result.mode,
    analysis_sources: result.groundingSources,
    analyzed_at: now,
    updated_at: now,
  });
  if (!item.title || !String(item.title).trim()) {
    item.title = result.description.slice(0, 60);
  }

  // Replace comps the same way persistResearchSuccess does.
  for (const c of store.tables.comps) {
    if (c.item_id === item.id && c.ledger_id === ledgerId && !c.deleted_at) {
      c.deleted_at = now;
    }
  }
  result.ebayComps.forEach((comp) => {
    if (typeof comp.price !== 'number') return;
    store.tables.comps.push({
      id: crypto.randomUUID(),
      item_id: item.id,
      ledger_id: ledgerId,
      source: comp.source || 'eBay.ca',
      title: String(comp.title || 'Comparable listing').slice(0, 300),
      price: comp.price,
      currency: comp.currency === 'USD' ? 'USD' : workspace.currency,
      original_price: comp.price,
      original_currency: comp.currency || null,
      condition: comp.condition || null,
      url: comp.itemWebUrl || null,
      excluded: false,
      exclude_reason: null,
      captured_at: now,
      deleted_at: null,
    });
  });

  Object.assign(job, {
    status: 'done',
    result,
    engine: result.engine,
    finished_at: now,
    claimed_at: now,
  });
  decrementCredit(ledgerId, 'scan_credits');
  return { status: 200, body: { job: job as ResearchJob, claimed: true } };
}

export async function runDemoListingJob(
  jobId: string,
  ledgerId: string,
  workspace: WorkspaceContext
): Promise<
  | { status: 200; body: Record<string, unknown> }
  | { status: 404; body: Record<string, unknown> }
> {
  const store = getDemoStore();
  const job = store.tables.research_jobs.find(
    (j) => j.id === jobId && j.ledger_id === ledgerId
  );
  if (!job || job.kind !== 'listing') {
    return { status: 404, body: { error: 'Listing job not found' } };
  }
  if (job.status !== 'queued') {
    return { status: 200, body: { job, claimed: false } };
  }
  const item = store.tables.items.find((i) => i.id === job.item_id && i.ledger_id === ledgerId && !i.deleted_at);
  if (!item) return { status: 404, body: { error: 'Item not found' } };

  await demoDelay(650);
  const payload = (job.payload ?? {}) as { tone?: ListingTone; platform?: 'all' | ListingPlatformKey };
  const tone: ListingTone = payload.tone ?? 'warm';
  const platform = payload.platform ?? 'all';
  const platforms: ListingPlatformKey[] =
    platform === 'all' ? ['marketplace', 'ebay', 'etsy'] : [platform];

  const generated = buildDemoListingDrafts(
    item as unknown as InventoryItem,
    tone,
    platforms,
    workspace
  );
  const merged = {
    ...((item.listing_drafts ?? {}) as Record<string, unknown>),
    ...generated,
  };
  const now = new Date().toISOString();
  item.listing_drafts = merged;
  item.updated_at = now;
  Object.assign(job, {
    status: 'done',
    result: merged,
    engine: 'gemini',
    finished_at: now,
    claimed_at: now,
  });
  return { status: 200, body: { job, drafts: merged, claimed: true } };
}

export interface DemoCoverResult {
  photoId: string;
  preset: string;
  jobId: string;
  coverPath: string;
  thumbPath: string;
  photo: Record<string, unknown> & { signed_url?: string; thumb_url?: string };
  coverCredits: number;
}

export async function runDemoCoverJob(
  ledgerId: string,
  input: { itemId: string; sourcePhotoId: string; preset: string }
): Promise<{ status: 200; body: DemoCoverResult } | { status: 404 | 402; body: { error: string } }> {
  const store = getDemoStore();
  const item = store.tables.items.find(
    (i) => i.id === input.itemId && i.ledger_id === ledgerId && !i.deleted_at
  );
  if (!item) return { status: 404, body: { error: 'Item not found' } };
  const source = store.tables.item_photos.find(
    (p) => p.id === input.sourcePhotoId && p.item_id === input.itemId && p.ledger_id === ledgerId && !p.deleted_at
  );
  if (!source) return { status: 404, body: { error: 'Photo not found' } };
  const ledger = store.tables.ledgers.find((l) => l.id === ledgerId);
  if (!ledger || Number(ledger.cover_credits ?? 0) < 1) {
    return { status: 402, body: { error: 'Out of cover credits' } };
  }

  await demoDelay(900);

  const slug = demoSlugFromPath(String(source.storage_path ?? ''));
  let coverPath = String(source.storage_path ?? '');
  if (slug) {
    const candidate = demoPhotoPath(`${slug}-cover-${input.preset}.png`);
    if (getDemoFile(candidate)) coverPath = candidate;
  }

  for (const p of store.tables.item_photos) {
    if (p.item_id === input.itemId) p.is_cover = false;
  }
  const minSort = Math.min(
    0,
    ...store.tables.item_photos
      .filter((p) => p.item_id === input.itemId)
      .map((p) => Number(p.sort_order ?? 0))
  );
  const now = new Date().toISOString();
  const photoId = crypto.randomUUID();
  const photo: Record<string, unknown> = {
    id: photoId,
    item_id: input.itemId,
    ledger_id: ledgerId,
    storage_path: coverPath,
    thumb_path: coverPath,
    sort_order: minSort - 1,
    is_cover: true,
    kind: 'enhanced',
    background: input.preset,
    source_photo_id: source.id,
    dhash: null,
    enhance_meta: { engine: 'gemini', model: 'demo-cover-studio', preset: input.preset, generated_at: now },
    created_at: now,
    deleted_at: null,
  };
  store.tables.item_photos.push(photo);
  ledger.cover_credits = Math.max(0, Number(ledger.cover_credits ?? 0) - 1);

  return {
    status: 200,
    body: {
      photoId,
      preset: input.preset,
      jobId: `demo-cover-${photoId}`,
      coverPath,
      thumbPath: coverPath,
      photo: {
        ...photo,
        signed_url: resolveDemoStorageUrl(coverPath),
        thumb_url: resolveDemoStorageUrl(coverPath),
      },
      coverCredits: Number(ledger.cover_credits ?? 0),
    },
  };
}

export async function undoDemoCover(ledgerId: string, itemId: string, photoId: string): Promise<boolean> {
  const store = getDemoStore();
  const photo = store.tables.item_photos.find(
    (p) => p.id === photoId && p.item_id === itemId && p.ledger_id === ledgerId
  );
  if (!photo) return false;
  photo.deleted_at = new Date().toISOString();
  const remaining = store.tables.item_photos.filter(
    (p) => p.item_id === itemId && p.ledger_id === ledgerId && !p.deleted_at
  );
  const original = remaining.find((p) => p.kind === 'original');
  const target = remaining.find((p) => p.is_cover) ?? original;
  for (const p of remaining) p.is_cover = target ? p.id === target.id : false;
  return true;
}
