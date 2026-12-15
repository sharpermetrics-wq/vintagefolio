import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The listing route must hand the model the same photos the item page shows — never an
// original that a post-ready copy has replaced — and listings never consume scan credits.
// Lifecycle RPCs (claim/finish) run on the service-role client only.
const { createClient, createAdminClient, generateWithFallback, getRouteSession } = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  generateWithFallback: vi.fn(),
  getRouteSession: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }));
vi.mock('@/lib/auth-server', () => ({ getRouteSession }));
vi.mock('@/lib/ai-engine', () => ({ generateWithFallback, combineEngines: () => 'gemini' }));
vi.mock('@/lib/research-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/research-server')>()),
  resizeImageBufferForAI: vi.fn(async () => 'data:image/jpeg;base64,AAAA'),
}));
vi.mock('@/lib/prompts/listings', () => ({
  buildListingPrompt: () => 'prompt',
  parseListingResult: () => ({ marketplace: { title: 'Blue vase', body: 'Lovely' } }),
}));

import { POST } from '@/app/api/listings/run/route';

const ledgerId = 'ledger';
const itemId = 'b6846ae1-7b74-46cd-9b07-1ffa3865e2da';
const jobId = '54a612b9-29cc-4885-a50e-e05e5344e087';
const job = { id: jobId, item_id: itemId, ledger_id: ledgerId, kind: 'listing', status: 'queued', created_at: '2026-11-24T10:00:00Z', payload: {} };
const item = { id: itemId, ledger_id: ledgerId, title: 'Vase', description: '', listing_drafts: {} };

const downloaded: string[] = [];
const rpcCalls: string[] = [];
const adminCalls: { name: string; args: Record<string, unknown> }[] = [];
const itemUpdates: unknown[] = [];
let finishTransitions = true;
let photoRows: unknown[] = [];

function builder(table: string) {
  const c: Record<string, unknown> = {};
  const self = () => c;
  for (const k of ['select', 'eq', 'is', 'order', 'limit']) c[k] = vi.fn(self);
  c.update = vi.fn((patch: unknown) => { itemUpdates.push(patch); return c; });
  c.maybeSingle = vi.fn(async () => ({ data: table === 'research_jobs' ? job : null, error: null }));
  c.single = vi.fn(async () => ({ data: table === 'items' ? item : { ...job, status: 'done' }, error: null }));
  c.then = (resolve: (v: unknown) => unknown) => resolve({ data: table === 'item_photos' ? photoRows : null, error: null });
  return c;
}

beforeEach(() => {
  downloaded.length = 0;
  rpcCalls.length = 0;
  adminCalls.length = 0;
  itemUpdates.length = 0;
  finishTransitions = true;
  photoRows = [];
  createAdminClient.mockReturnValue({
    rpc: async (name: string, args: Record<string, unknown>) => {
      adminCalls.push({ name, args });
      if (name === 'claim_research_job') return { data: [job], error: null };
      if (name === 'finish_research_job') return { data: finishTransitions, error: null };
      return { data: null, error: null };
    },
  });
  getRouteSession.mockResolvedValue({
    user: { id: 'u', email: 'a@b.c' },
    ledgerId,
    ledger: { id: ledgerId, name: 'Shop', sku_prefix: 'VF', currency: 'USD', ebay_marketplace: 'EBAY_US', location_label: '', plan: 'free', scan_credits: 0, cover_credits: 0 },
  });
  generateWithFallback.mockResolvedValue({ text: '{}', engine: 'gemini', model: 'gemini-2.5-flash', groundingSources: [] });
  createClient.mockResolvedValue({
    rpc: async (name: string) => {
      rpcCalls.push(name);
      return { data: null, error: null };
    },
    from: (table: string) => builder(table),
    storage: {
      from: () => ({
        download: async (path: string) => {
          downloaded.push(path);
          return { data: new Blob([Uint8Array.from([1, 2, 3])]), error: null };
        },
      }),
    },
  });
});

const run = () => POST(new NextRequest('http://localhost/api/listings/run', {
  method: 'POST', body: JSON.stringify({ jobId }),
}));

describe('listing generation route', () => {
  it('sends the post-ready copy instead of the original it replaced', async () => {
    photoRows = [
      { id: 'o1', storage_path: `${ledgerId}/item/o1.jpg`, sort_order: 0, is_cover: true, kind: 'original', background: null, source_photo_id: null, deleted_at: null },
      { id: 'e1', storage_path: `${ledgerId}/item/e1.jpg`, sort_order: 1, is_cover: false, kind: 'enhanced', background: null, source_photo_id: 'o1', deleted_at: null },
    ];
    const res = await run();
    expect(res.status).toBe(200);
    expect(downloaded).toEqual([`${ledgerId}/item/e1.jpg`]);
    expect(generateWithFallback).toHaveBeenCalledWith({ images: ['data:image/jpeg;base64,AAAA'], prompt: 'prompt', mode: 'fast' });
    const body = await res.json();
    expect(body.drafts.engine).toBe('gemini');
  });

  it('still sends photos that have no post-ready copy, capped at four', async () => {
    photoRows = Array.from({ length: 6 }, (_, i) => ({
      id: `p${i}`, storage_path: `${ledgerId}/item/p${i}.jpg`, sort_order: i, is_cover: i === 0,
      kind: 'original', background: null, source_photo_id: null, deleted_at: null,
    }));
    const res = await run();
    expect(res.status).toBe(200);
    expect(downloaded).toEqual([0, 1, 2, 3].map((i) => `${ledgerId}/item/p${i}.jpg`));
  });

  it('never reads photos outside the workspace folder', async () => {
    photoRows = [
      { id: 'x', storage_path: 'other-ledger/item/x.jpg', sort_order: 0, is_cover: true, kind: 'original', background: null, source_photo_id: null, deleted_at: null },
    ];
    await run();
    expect(downloaded).toEqual([]);
  });

  it('is free: never touches scan credits', async () => {
    await run();
    expect(rpcCalls).not.toContain('consume_ledger_credit');
    expect(rpcCalls).not.toContain('refund_ledger_credit');
  });

  it('claims and finishes through the service-role client, never the session client', async () => {
    await run();
    expect(adminCalls.map((c) => c.name)).toEqual(['claim_research_job', 'finish_research_job']);
    expect(rpcCalls).not.toContain('claim_research_job');
    expect(rpcCalls).not.toContain('finish_research_job');
  });

  it('finishes the job BEFORE writing drafts', async () => {
    await run();
    expect(adminCalls.at(-1)?.args).toMatchObject({ p_job_id: jobId, p_ok: true });
    expect(itemUpdates).toHaveLength(1);
  });

  it('writes and returns nothing when the job was already closed (finish returned false)', async () => {
    finishTransitions = false;
    const res = await run();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.drafts).toBeUndefined();
    expect(itemUpdates).toHaveLength(0);
    expect(adminCalls.filter((c) => c.name === 'finish_research_job').map((c) => c.args.p_ok)).toEqual([true, false]);
  });

  it('rejects a job from another workspace before any service-role call', async () => {
    const foreign = { ...job, ledger_id: 'someone-else' };
    createClient.mockResolvedValue({
      rpc: async () => ({ data: null, error: null }),
      from: (table: string) => {
        const b = builder(table);
        b.maybeSingle = vi.fn(async () => ({ data: table === 'research_jobs' ? foreign : null, error: null }));
        return b;
      },
      storage: { from: () => ({}) },
    });
    expect((await run()).status).toBe(404);
    expect(adminCalls).toHaveLength(0);
  });

  it('rejects signed-out callers', async () => {
    getRouteSession.mockResolvedValue(null);
    expect((await run()).status).toBe(401);
  });
});
