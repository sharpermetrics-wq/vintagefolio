import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Scan-credit metering for /api/research/run (research + sourcing):
 *  - research_jobs row exists first; its id is the credit ref_id
 *  - consume_ledger_credit(ledger,'scan',jobId,1) before any AI work
 *  - 402 { error: 'Out of scan credits' } when the debit is refused
 *  - on failure: finish_research_job(..., false, ...) FIRST, then refund_ledger_credit
 *  - claim/finish/refund are service-role only (admin client); consume runs as the member
 *  - finish_research_job returns boolean; false on the success path means nothing is written
 */
const { createClient, createAdminClient, getRouteSession, runResearch, runSourcing } = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  getRouteSession: vi.fn(),
  runResearch: vi.fn(),
  runSourcing: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }));
vi.mock('@/lib/auth-server', () => ({ getRouteSession }));
vi.mock('@/lib/ai-engine', () => ({
  generateWithFallback: vi.fn(),
  combineEngines: (e: string[]) => (e.includes('deepseek') ? 'deepseek' : 'gemini'),
}));

vi.mock('@/lib/research-server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/research-server')>();
  return {
    ...actual,
    runResearch,
    runSourcing,
    resizeImageBufferForAI: vi.fn(async () => 'data:image/jpeg;base64,AAAA'),
  };
});

import { POST } from '@/app/api/research/run/route';
import { runMeteredScanJob } from '@/lib/research-server';

const ledgerId = '11111111-1111-4111-8111-111111111111';
const jobId = '54a612b9-29cc-4885-a50e-e05e5344e087';
const itemId = 'b6846ae1-7b74-46cd-9b07-1ffa3865e2da';

type Call = { name: string; args: Record<string, unknown>; via: 'session' | 'admin' };
let calls: Call[] = [];
let consumeResult = true;
let stolenBeforeFinish = false;
let job: Record<string, unknown>;
const writes: { table: string; op: string }[] = [];
const events: string[] = [];

function builder(table: string) {
  const c: Record<string, unknown> = {};
  const self = () => c;
  for (const k of ['select', 'eq', 'is', 'order', 'limit', 'in']) c[k] = vi.fn(self);
  for (const op of ['update', 'insert']) c[op] = vi.fn(() => { writes.push({ table, op }); events.push(`${op}:${table}`); return c; });
  c.maybeSingle = vi.fn(async () => ({ data: table === 'research_jobs' ? job : null, error: null }));
  c.single = vi.fn(async () => ({ data: null, error: null }));
  c.then = (resolve: (v: unknown) => unknown) =>
    resolve({
      data: table === 'item_photos'
        ? [{ id: 'p', storage_path: `${ledgerId}/${itemId}/p.jpg`, sort_order: 0, is_cover: true, kind: 'original', background: null, source_photo_id: null, deleted_at: null }]
        : null,
      error: null,
    });
  return c;
}

const SERVICE_ONLY = new Set(['claim_research_job', 'finish_research_job', 'refund_ledger_credit']);

function makeClient(via: 'session' | 'admin' = 'session') {
  return {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args, via });
      events.push(name);
      // Mirrors the S2 grants: lifecycle RPCs are revoked from `authenticated`.
      if (via === 'session' && SERVICE_ONLY.has(name)) return { data: null, error: { message: 'permission denied' } };
      if (name === 'consume_ledger_credit') return { data: consumeResult, error: null };
      if (name === 'claim_research_job') {
        if (job.status !== 'queued') return { data: [], error: null };
        job = { ...job, status: 'running' };
        return { data: [job], error: null };
      }
      if (name === 'finish_research_job') {
        if (stolenBeforeFinish && args.p_ok) job = { ...job, status: 'failed' };
        if (job.status !== 'running' && job.status !== 'queued') return { data: false, error: null };
        job = { ...job, status: args.p_ok ? 'done' : 'failed', engine: args.p_engine ?? job.engine };
        return { data: true, error: null };
      }
      if (name === 'refund_ledger_credit') {
        // Mirrors the SQL guard: refunds require the job to be 'failed' already.
        return { data: job.status === 'failed', error: null };
      }
      return { data: null, error: null };
    }),
    from: (table: string) => builder(table),
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([Uint8Array.from([1])]), error: null }),
      }),
    },
  };
}

const researchResult = {
  description: 'Vase', assigned_aesthetic: 'Classic Vintage', background: '', estimatedPrice: '$20 - $30',
  timeFrame: '', profitPotential: '', rating: 50, recommendedPlatform: 'eBay', under_floor: false,
  ebayComps: [], groundingSources: [], model_used: 'gemini-2.5-flash', mode: 'fast', engine: 'gemini',
  started_at: 'a', finished_at: 'b',
};

beforeEach(() => {
  calls = [];
  writes.length = 0;
  events.length = 0;
  consumeResult = true;
  stolenBeforeFinish = false;
  job = { id: jobId, ledger_id: ledgerId, item_id: itemId, kind: 'research', mode: 'fast', status: 'queued', engine: null, created_at: 'now', payload: {} };
  getRouteSession.mockResolvedValue({
    user: { id: 'u', email: 'a@b.c' },
    ledgerId,
    ledger: { id: ledgerId, name: 'Shop', sku_prefix: 'VF', currency: 'USD', ebay_marketplace: 'EBAY_US', location_label: '', plan: 'free', scan_credits: 3, cover_credits: 2 },
  });
  createClient.mockImplementation(async () => makeClient('session'));
  createAdminClient.mockImplementation(() => makeClient('admin'));
  runResearch.mockReset();
  runSourcing.mockReset();
});

const post = () => POST(new NextRequest('http://localhost/api/research/run', { method: 'POST', body: JSON.stringify({ jobId }) }));
const names = () => calls.map((c) => c.name);

describe('/api/research/run scan-credit metering', () => {
  it('debits one scan credit (ref = research job id) before running research', async () => {
    runResearch.mockResolvedValue(researchResult);
    const res = await post();
    expect(res.status).toBe(200);
    expect(calls[0]).toEqual({
      name: 'consume_ledger_credit',
      args: { p_ledger_id: ledgerId, p_kind: 'scan', p_ref_id: jobId, p_amount: 1 },
      via: 'session',
    });
    expect(names().indexOf('consume_ledger_credit')).toBeLessThan(names().indexOf('claim_research_job'));
    expect(runResearch).toHaveBeenCalledTimes(1);
    expect(names()).not.toContain('refund_ledger_credit');
    expect(job.status).toBe('done');
  });

  it('returns 402 with a clean payload and runs no AI when out of scan credits', async () => {
    consumeResult = false;
    const res = await post();
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error).toBe('Out of scan credits');
    expect(body.code).toBe('out_of_credits');
    expect(runResearch).not.toHaveBeenCalled();
    expect(names()).not.toContain('refund_ledger_credit');
  });

  it('on failure marks the job failed FIRST, then refunds the scan credit', async () => {
    runResearch.mockRejectedValue(new Error('Gemini and DeepSeek both down'));
    const res = await post();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.refunded).toBe(true);

    const finishIdx = names().lastIndexOf('finish_research_job');
    const refundIdx = names().indexOf('refund_ledger_credit');
    expect(finishIdx).toBeGreaterThan(-1);
    expect(refundIdx).toBeGreaterThan(finishIdx);
    expect(calls[finishIdx].args).toMatchObject({ p_job_id: jobId, p_ok: false, p_result: null, p_error: 'Gemini and DeepSeek both down' });
    expect(calls[refundIdx].args).toEqual({
      p_ledger_id: ledgerId, p_kind: 'scan', p_ref_id: jobId, p_note: 'Gemini and DeepSeek both down',
    });
  });

  it('meters sourcing jobs the same way', async () => {
    job = { ...job, kind: 'sourcing', item_id: null, mode: 'lightning', payload: { query: 'pyrex bowl', imageDataUrls: [] } };
    runSourcing.mockRejectedValue(new Error('boom'));
    const res = await post();
    expect(res.status).toBe(500);
    expect(names()[0]).toBe('consume_ledger_credit');
    expect(names().indexOf('refund_ledger_credit')).toBeGreaterThan(names().lastIndexOf('finish_research_job'));
  });

  describe('sourcing jobs', () => {
    const sourcingJob = () => ({ ...job, kind: 'sourcing', item_id: null, mode: 'lightning', payload: { query: 'pyrex bowl', imageDataUrls: [] } });
    const sourcingResult = { query: 'pyrex bowl', engine: 'gemini' };

    it('sourcing: runs claim/finish/refund only on the service-role client', async () => {
      job = sourcingJob();
      runSourcing.mockRejectedValue(new Error('down'));
      await post();
      for (const c of calls) expect(c.via).toBe(SERVICE_ONLY.has(c.name) ? 'admin' : 'session');
      expect(names()).toEqual(['consume_ledger_credit', 'claim_research_job', 'finish_research_job', 'refund_ledger_credit']);
    });

    it('sourcing: on failure marks the job failed FIRST, then refunds', async () => {
      job = sourcingJob();
      runSourcing.mockRejectedValue(new Error('boom'));
      await post();
      const finishes = calls.filter((c) => c.name === 'finish_research_job');
      expect(finishes.map((c) => c.args.p_ok)).toEqual([false]);
      expect(names().indexOf('refund_ledger_credit')).toBeGreaterThan(names().indexOf('finish_research_job'));
      expect(calls.find((c) => c.name === 'refund_ledger_credit')?.args).toMatchObject({ p_kind: 'scan', p_ref_id: jobId });
    });

    it('sourcing: finish=false writes nothing and returns an error, not the result', async () => {
      job = sourcingJob();
      runSourcing.mockResolvedValue(sourcingResult);
      stolenBeforeFinish = true;
      const res = await post();
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body.error).toBeTruthy();
      expect(body.result).toBeUndefined();
      expect(body.job?.result ?? null).toBeNull();
      expect(writes).toEqual([]);
    });

    it('sourcing: a job owned by another workspace stops before any admin call', async () => {
      job = { ...sourcingJob(), ledger_id: '22222222-2222-4222-8222-222222222222' };
      const res = await post();
      expect(res.status).toBe(404);
      expect(calls.filter((c) => c.via === 'admin')).toHaveLength(0);
      expect(runSourcing).not.toHaveBeenCalled();
    });
  });

  it('runs claim/finish/refund only on the service-role client', async () => {
    runResearch.mockRejectedValue(new Error('down'));
    await post();
    for (const c of calls) {
      expect(c.via).toBe(SERVICE_ONLY.has(c.name) ? 'admin' : 'session');
    }
    expect(names()).toEqual(['consume_ledger_credit', 'claim_research_job', 'finish_research_job', 'refund_ledger_credit']);
  });

  it('finishes the job BEFORE writing the item and comps', async () => {
    runResearch.mockResolvedValue(researchResult);
    const res = await post();
    expect(res.status).toBe(200);
    expect(job.status).toBe('done');
    const finishIdx = events.indexOf('finish_research_job');
    expect(finishIdx).toBeGreaterThan(-1);
    expect(events.indexOf('update:items')).toBeGreaterThan(finishIdx);
    expect(events.indexOf('update:comps')).toBeGreaterThan(finishIdx);
    expect(calls.find((c) => c.name === 'finish_research_job')?.args.p_ok).toBe(true);
  });

  it('writes nothing and returns no result when finish reports no transition', async () => {
    runResearch.mockResolvedValue(researchResult);
    stolenBeforeFinish = true; // e.g. the job was closed elsewhere while the AI ran
    const res = await post();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.result).toBeUndefined();
    expect(writes).toEqual([]);
  });

  it('rejects a job owned by another workspace before any service-role call', async () => {
    job = { ...job, ledger_id: '22222222-2222-4222-8222-222222222222' };
    const res = await post();
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('rejects signed-out callers before touching credits', async () => {
    getRouteSession.mockResolvedValue(null);
    expect((await post()).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});

describe('runMeteredScanJob', () => {
  it('would not refund if the job were not marked failed first (refund guard)', async () => {
    // Sanity check of the mock guard used above: refund before finish returns false.
    const client = makeClient('admin');
    job = { ...job, status: 'running' };
    const { data } = await client.rpc('refund_ledger_credit', { p_ref_id: jobId });
    expect(data).toBe(false);
  });

  it('records the engine that ran when persisting fails after the AI call', async () => {
    const outcome = await runMeteredScanJob({
      supabase: makeClient('session') as never,
      admin: makeClient('admin') as never,
      ledgerId,
      jobId,
      execute: async () => ({ result: researchResult, engine: 'deepseek' as const }),
      persist: async () => { throw new Error('db write failed'); },
    });
    expect(outcome).toEqual({ status: 'failed', error: 'db write failed', refunded: true });
    const finish = calls.find((c) => c.name === 'finish_research_job');
    expect(finish?.args.p_engine).toBe('deepseek');
  });

  it('does not double-run a job that is already claimed', async () => {
    job = { ...job, status: 'running' };
    const execute = vi.fn();
    const outcome = await runMeteredScanJob({ supabase: makeClient('session') as never, admin: makeClient('admin') as never, ledgerId, jobId, execute, persist: vi.fn() });
    expect(outcome).toEqual({ status: 'not_claimed' });
    expect(execute).not.toHaveBeenCalled();
  });
});
