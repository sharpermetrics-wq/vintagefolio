import sharp from 'sharp';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildPass1Prompt,
  buildPass2Prompt,
  deriveShortTitle,
  isUnderFloor,
  parsePass1Result,
  parsePass2Result,
} from './research';
import {
  buildSourcingIdentifyPrompt,
  buildSourcingPricingPrompt,
  parseSourcingIdentifyResult,
  parseSourcingPricingResult,
} from './prompts/sourcing';
import { combineEngines, generateWithFallback } from './ai-engine';
import type {
  ResearchEbayComp,
  ResearchEngine,
  ResearchJob,
  ResearchMode,
  ResearchResult,
  SourcingResult,
} from './types';
import {
  DEFAULT_WORKSPACE,
  normalizeCurrency,
  type EbayMarketplace,
  type WorkspaceContext,
} from './workspace';

// ---------------------------------------------------------------------------
// eBay Browse API (comps) — marketplace follows the workspace setting
// ---------------------------------------------------------------------------

let cachedEbayToken: string | null = null;
let ebayTokenExpiryMs = 0;

async function getEbayAccessToken(): Promise<string | null> {
  const clientId = process.env.EBAY_CLIENT_ID;
  const clientSecret = process.env.EBAY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.warn('EBAY_CLIENT_ID or EBAY_CLIENT_SECRET is not configured');
    return null;
  }
  if (cachedEbayToken && Date.now() < ebayTokenExpiryMs - 60_000) return cachedEbayToken;

  try {
    const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const res = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: 'Basic ' + credentials,
      },
      body: 'grant_type=client_credentials&scope=https://api.ebay.com/oauth/api_scope',
    });
    if (!res.ok) {
      console.warn('eBay token error:', res.status);
      return null;
    }
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    cachedEbayToken = data.access_token;
    ebayTokenExpiryMs = Date.now() + (data.expires_in ?? 7200) * 1000;
    return cachedEbayToken;
  } catch (err) {
    console.warn('Failed to authenticate with eBay API:', err);
    return null;
  }
}

export function ebaySourceLabel(marketplace: EbayMarketplace): string {
  return marketplace === 'EBAY_CA' ? 'eBay.ca' : 'eBay.com';
}

export async function searchEbayComps(
  query: string,
  marketplace: EbayMarketplace,
  limit = 3
): Promise<ResearchEbayComp[]> {
  const token = await getEbayAccessToken();
  if (!token) return [];

  try {
    const url = `https://api.ebay.com/buy/browse/v1/item_summary/search?q=${encodeURIComponent(query)}&limit=${limit}`;
    const res = await fetch(url, {
      headers: {
        Authorization: 'Bearer ' + token,
        'X-EBAY-C-MARKETPLACE-ID': marketplace,
      },
    });
    if (!res.ok) {
      console.warn(`eBay ${marketplace} search failed for "${query}":`, res.status);
      return [];
    }
    const data = (await res.json()) as {
      itemSummaries?: Array<{
        title?: string;
        price?: { value?: string; currency?: string };
        condition?: string;
        itemWebUrl?: string;
      }>;
    };
    const fallbackCurrency = marketplace === 'EBAY_CA' ? 'CAD' : 'USD';
    return (data.itemSummaries ?? []).map((item) => {
      const valueNum = item.price?.value ? Number(item.price.value) : null;
      return {
        title: item.title || 'eBay Item',
        price: valueNum !== null && Number.isFinite(valueNum) ? valueNum : null,
        currency: item.price?.currency || fallbackCurrency,
        source: ebaySourceLabel(marketplace),
        condition: item.condition || 'Pre-owned',
        itemWebUrl: item.itemWebUrl || '#',
      };
    });
  } catch (err) {
    console.warn(`Error searching eBay ${marketplace} for "${query}":`, err);
    return [];
  }
}

async function collectComps(queries: string[], marketplace: EbayMarketplace): Promise<ResearchEbayComp[]> {
  const all: ResearchEbayComp[] = [];
  const seen = new Set<string>();
  const add = (comps: ResearchEbayComp[]) => {
    for (const comp of comps) {
      if (seen.has(comp.itemWebUrl)) continue;
      seen.add(comp.itemWebUrl);
      all.push(comp);
    }
  };
  for (const q of queries) add(await searchEbayComps(q, marketplace, 3));
  // Smaller marketplaces often return nothing for long queries: retry with the first 4 words.
  if (all.length === 0) {
    for (const q of queries) {
      const short = q.split(/\s+/).slice(0, 4).join(' ');
      if (!short || short === q) continue;
      add(await searchEbayComps(short, marketplace, 3));
      if (all.length >= 3) break;
    }
  }
  return all;
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

/** Resize/rotate a stored photo into a compact JPEG data URL for the AI models. */
export async function resizeImageBufferForAI(buffer: Buffer): Promise<string> {
  const resized = await sharp(buffer)
    .rotate()
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  return `data:image/jpeg;base64,${resized.toString('base64')}`;
}

// ---------------------------------------------------------------------------
// Research (Fast / Detailed) and Sourcing (Lightning)
// ---------------------------------------------------------------------------

export async function runResearch(
  imageDataUrls: string[],
  mode: ResearchMode,
  workspace: WorkspaceContext = DEFAULT_WORKSPACE
): Promise<ResearchResult> {
  if (imageDataUrls.length === 0) throw new Error('At least one photo is required for research');

  const startedAt = new Date().toISOString();
  const images = imageDataUrls.slice(0, 4);

  const pass1 = await generateWithFallback({ images, prompt: buildPass1Prompt(images.length), mode });
  const pass1Data = parsePass1Result(pass1.text);

  const queries = pass1Data.suggestedQueries.slice(0, 3).filter(Boolean);
  const ebayComps = await collectComps(queries, workspace.ebay_marketplace);

  // Detailed mode: native Google Search grounding on Pass 2.
  const grounded = mode === 'detailed';
  const pass2 = await generateWithFallback({
    images,
    prompt: buildPass2Prompt(pass1Data, ebayComps, images.length, workspace, { grounded }),
    mode,
    grounded,
  });
  const pass2Data = parsePass2Result(pass2.text);

  return {
    description: pass2Data.description,
    assigned_aesthetic: pass2Data.assigned_aesthetic,
    background: pass2Data.background,
    estimatedPrice: pass2Data.estimatedPrice,
    timeFrame: pass2Data.timeFrame,
    profitPotential: pass2Data.profitPotential,
    rating: pass2Data.rating,
    recommendedPlatform: pass2Data.recommendedPlatform,
    under_floor: isUnderFloor(pass2Data.estimatedPrice),
    ebayComps: ebayComps.slice(0, 5),
    groundingSources: pass2.groundingSources,
    investigationNotes: {
      makerMark: pass1Data.makerMark,
      materialsAndEra: pass1Data.materialsAndEra,
      conditionNotes: pass1Data.conditionNotes,
      suggestedQueries: queries,
    },
    model_used: pass2.model,
    mode,
    engine: combineEngines([pass1.engine, pass2.engine]),
    started_at: startedAt,
    finished_at: new Date().toISOString(),
  };
}

export async function runSourcing(
  imageDataUrls: string[],
  queryText: string | undefined,
  workspace: WorkspaceContext = DEFAULT_WORKSPACE
): Promise<SourcingResult> {
  const images = imageDataUrls.slice(0, 4);
  if (images.length === 0 && !queryText?.trim()) {
    throw new Error('At least one photo or a search query is required');
  }
  const startedAt = new Date().toISOString();

  const identify = await generateWithFallback({
    images,
    prompt: buildSourcingIdentifyPrompt(images.length, queryText, workspace),
    mode: 'lightning',
  });
  const identifyData = parseSourcingIdentifyResult(identify.text);

  const queries = identifyData.suggestedQueries.slice(0, 3).filter(Boolean);
  if (queries.length === 0 && queryText?.trim()) queries.push(queryText.trim());
  const ebayComps = await collectComps(queries, workspace.ebay_marketplace);

  const pricing = await generateWithFallback({
    images,
    prompt: buildSourcingPricingPrompt(identifyData, ebayComps, images.length, queryText, workspace),
    mode: 'lightning',
  });
  const pricingData = parseSourcingPricingResult(pricing.text);

  return {
    title: pricingData.title,
    summary: pricingData.summary || identifyData.subtitle,
    estimatedLow: pricingData.estimatedLow,
    estimatedHigh: pricingData.estimatedHigh,
    estimatedLikely: pricingData.estimatedLikely,
    sellTime: pricingData.sellTime,
    confidence: pricingData.confidence,
    compsCount: ebayComps.length,
    recommendedPlatform: pricingData.recommendedPlatform,
    ebayComps: ebayComps.slice(0, 5),
    under_floor: pricingData.estimatedLikely < 15,
    model_used: pricing.model,
    mode: 'lightning',
    engine: combineEngines([identify.engine, pricing.engine]),
    started_at: startedAt,
    finished_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Job lifecycle + scan-credit metering
// ---------------------------------------------------------------------------

/** Thrown when finish_research_job reports the job did not transition (already finished elsewhere). */
export class JobNotFinishedError extends Error {
  constructor(message = 'This job was already closed; its result was not saved.') {
    super(message);
    this.name = 'JobNotFinishedError';
  }
}

/**
 * finish_research_job (service_role only). Returns true only when the job actually moved
 * out of queued/running. `admin` must be the service-role client and the caller must
 * already have verified that the job belongs to the session's ledger.
 */
export async function finishResearchJob(
  admin: SupabaseClient,
  jobId: string,
  outcome:
    | { ok: true; result: unknown; engine: ResearchEngine }
    | { ok: false; error: string; engine: ResearchEngine | null }
): Promise<boolean> {
  const { data, error } = await admin.rpc('finish_research_job', {
    p_job_id: jobId,
    p_ok: outcome.ok,
    p_result: outcome.ok ? outcome.result : null,
    p_error: outcome.ok ? null : outcome.error,
    p_engine: outcome.engine,
  });
  if (error) throw new Error(`Failed to save job result: ${error.message}`);
  return data === true;
}

/** Success path: finish the job FIRST; anything but a real transition is a failure. */
export async function finishResearchJobOrThrow(
  admin: SupabaseClient,
  jobId: string,
  result: unknown,
  engine: ResearchEngine
): Promise<void> {
  const finished = await finishResearchJob(admin, jobId, { ok: true, result, engine });
  if (!finished) throw new JobNotFinishedError();
}

export interface MeteredJobOptions<T> {
  /** The caller's session client: consume_ledger_credit runs as the signed-in member. */
  supabase: SupabaseClient;
  /** Service-role client for claim/finish/refund (revoked from `authenticated`). */
  admin: SupabaseClient;
  ledgerId: string;
  /**
   * research_jobs.id — already inserted (status 'queued') and ALREADY VERIFIED to belong to
   * `ledgerId` by the caller (service_role skips membership checks). Doubles as the credit ref_id.
   */
  jobId: string;
  /** Runs the AI work and reports which engine produced the result. */
  execute: () => Promise<{ result: T; engine: ResearchEngine }>;
  /** Persists a successful result. Must finish the job (finishResearchJobOrThrow) BEFORE writing. */
  persist: (result: T, engine: ResearchEngine) => Promise<void>;
}

export type MeteredJobOutcome<T> =
  | { status: 'done'; result: T; engine: ResearchEngine }
  | { status: 'out_of_credits' }
  | { status: 'not_claimed' }
  | { status: 'failed'; error: string; refunded: boolean };

export const OUT_OF_SCAN_CREDITS = 'Out of scan credits';

/**
 * Scan-credit metered job runner (research + sourcing). The research_jobs row must already
 * exist and be owned by `ledgerId`; its id is the credit ref_id.
 *   1. consume_ledger_credit(ledger, 'scan', jobId, 1) [session] — false => out of credits
 *      (the queued job is closed as failed; nothing was debited so nothing is refunded)
 *   2. claim_research_job(jobId, 'gemini') [admin] — queued -> running
 *   3. execute + persist (persist finishes the job first and only writes if it transitioned)
 *   on failure: finish_research_job(jobId, false, null, err, engine) [admin] FIRST, then
 *               refund_ledger_credit(ledger, 'scan', jobId, err) [admin] — the refund RPC only
 *               succeeds once the research job is marked 'failed'.
 */
export async function runMeteredScanJob<T>(opts: MeteredJobOptions<T>): Promise<MeteredJobOutcome<T>> {
  const { supabase, admin, ledgerId, jobId } = opts;

  const { data: consumed, error: consumeErr } = await supabase.rpc('consume_ledger_credit', {
    p_ledger_id: ledgerId,
    p_kind: 'scan',
    p_ref_id: jobId,
    p_amount: 1,
  });
  if (consumeErr) throw new Error(`Credit check failed: ${consumeErr.message}`);

  if (consumed !== true) {
    const { data: claimed } = await admin.rpc('claim_research_job', {
      p_job_id: jobId,
      p_engine: 'gemini',
    });
    if (Array.isArray(claimed) && claimed.length > 0) {
      await finishResearchJob(admin, jobId, { ok: false, error: OUT_OF_SCAN_CREDITS, engine: null }).catch(
        (err) => console.error('Closing out-of-credit job failed:', err instanceof Error ? err.message : err)
      );
    }
    return { status: 'out_of_credits' };
  }

  const { data: claimedRows, error: claimErr } = await admin.rpc('claim_research_job', {
    p_job_id: jobId,
    p_engine: 'gemini',
  });
  if (claimErr || !Array.isArray(claimedRows) || claimedRows.length === 0) {
    // Already running/finished elsewhere (double click / second tab). consume() is idempotent per
    // ref_id, so this request did not debit a second credit.
    return { status: 'not_claimed' };
  }

  let engine: ResearchEngine | null = null;
  try {
    const run = await opts.execute();
    engine = run.engine;
    await opts.persist(run.result, run.engine);
    return { status: 'done', result: run.result, engine: run.engine };
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 900) || 'Research failed';
    // ORDER MATTERS: mark the job failed first, then refund (refund requires status = 'failed').
    await finishResearchJob(admin, jobId, { ok: false, error: message, engine }).catch((finishErr) =>
      console.error('Marking job failed did not save:', finishErr instanceof Error ? finishErr.message : finishErr)
    );
    const { data: refunded, error: refundErr } = await admin.rpc('refund_ledger_credit', {
      p_ledger_id: ledgerId,
      p_kind: 'scan',
      p_ref_id: jobId,
      p_note: message,
    });
    if (refundErr) console.error('Scan credit refund failed:', refundErr.message);
    return { status: 'failed', error: message, refunded: refunded === true };
  }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/**
 * Research success: finish_research_job(ok) [admin] FIRST and require a real transition,
 * THEN write the item analysis + comps with the caller's session client (RLS stays a wall).
 * If the job was already closed elsewhere, nothing is written and JobNotFinishedError is thrown.
 */
export async function persistResearchSuccess(
  clients: { supabase: SupabaseClient; admin: SupabaseClient },
  job: Pick<ResearchJob, 'id' | 'item_id' | 'ledger_id'>,
  result: ResearchResult,
  workspace: WorkspaceContext = DEFAULT_WORKSPACE
): Promise<void> {
  const { supabase, admin } = clients;
  await finishResearchJobOrThrow(admin, job.id, result, result.engine);
  if (!job.item_id) return;

  const { data: currentItem } = await supabase
    .from('items')
    .select('title, item_number')
    .eq('id', job.item_id)
    .eq('ledger_id', job.ledger_id)
    .maybeSingle();

  const itemPatch: Record<string, unknown> = {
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
  };
  if (currentItem && !currentItem.title?.trim() && result.description !== 'UNKNOWN') {
    itemPatch.title = deriveShortTitle(result.description, currentItem.item_number);
  }
  await supabase.from('items').update(itemPatch).eq('id', job.item_id).eq('ledger_id', job.ledger_id);

  // Soft-delete previous comps only after new research succeeds
  await supabase
    .from('comps')
    .update({ deleted_at: new Date().toISOString() })
    .eq('item_id', job.item_id)
    .eq('ledger_id', job.ledger_id)
    .is('deleted_at', null);

  const compRows = toCompRows(result.ebayComps, job.item_id, job.ledger_id, workspace);
  if (compRows.length > 0) await supabase.from('comps').insert(compRows);
}

/** Map eBay comps to `comps` rows (price + currency; the schema allows CAD/USD only). */
export function toCompRows(
  comps: ResearchEbayComp[],
  itemId: string,
  ledgerId: string,
  workspace: WorkspaceContext = DEFAULT_WORKSPACE
) {
  return comps
    .filter((c) => typeof c.price === 'number' && Number.isFinite(c.price))
    .map((c) => {
      const reported = String(c.currency || '').toUpperCase();
      return {
        item_id: itemId,
        ledger_id: ledgerId,
        source: c.source || ebaySourceLabel(workspace.ebay_marketplace),
        title: String(c.title || 'Comparable listing').slice(0, 300),
        price: c.price as number,
        currency: reported === 'CAD' || reported === 'USD' ? reported : normalizeCurrency(workspace.currency),
        original_price: c.price as number,
        original_currency: reported || null,
        condition: c.condition || null,
        url: c.itemWebUrl || null,
        excluded: false,
      };
    });
}
