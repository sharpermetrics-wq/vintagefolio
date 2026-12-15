import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * /api/photos/cover contract:
 *  - ownership (session) -> admin insert photo_jobs(cover) -> consume (session) -> admin claim
 *    -> download -> Gemini -> sharp -> upload -> admin insert_cover_photo -> admin finish(true)
 *  - claim/finish/refund/insert_cover_photo only on the service-role client
 *  - any failure after the debit: finish(false) FIRST, then refund, then delete objects
 */
const { createClient, createAdminClient, getRouteSession, generateCoverImage, normalizeCover, storage } = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  getRouteSession: vi.fn(),
  generateCoverImage: vi.fn(),
  normalizeCover: vi.fn(),
  storage: {
    downloadBuffer: vi.fn(),
    uploadBuffer: vi.fn(),
    deleteObjects: vi.fn(),
    createSignedReadUrls: vi.fn(),
  },
}));
vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }));
vi.mock('@/lib/auth-server', () => ({ getRouteSession }));
vi.mock('@/lib/cover-ai', () => ({ generateCoverImage, normalizeCover }));
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage')>()),
  getStorage: (ledgerId: string) => ({ provider: 'supabase', ledgerId, ...storage, createSignedUploadUrl: vi.fn() }),
}));

import { POST } from '@/app/api/photos/cover/route';

const ledgerId = '11111111-1111-4111-8111-111111111111';
const itemId = 'b6846ae1-7b74-46cd-9b07-1ffa3865e2da';
const photoId = '54a612b9-29cc-4885-a50e-e05e5344e087';
const jobId = '7d1c3c9e-8f0e-4a5e-9a51-0d7c0c7f0a11';
const newPhotoId = '9e5d0f3c-2a33-4c55-8d2b-3c4b5a6d7e8f';

const SERVICE_ONLY = new Set(['claim_cover_job', 'finish_cover_job', 'refund_ledger_credit', 'insert_cover_photo']);

let events: string[];
let calls: { name: string; args: Record<string, unknown>; via: 'session' | 'admin' }[];
let consumeResult: boolean;
let finishOk: boolean;
let itemRow: Record<string, unknown> | null;
let photoRow: Record<string, unknown> | null;

function query(table: string, via: 'session' | 'admin') {
  const c: Record<string, unknown> = {};
  const self = () => c;
  for (const k of ['select', 'eq', 'is', 'in', 'order', 'limit']) c[k] = vi.fn(self);
  c.insert = vi.fn((row: unknown) => {
    events.push(`${via}:insert:${table}`);
    calls.push({ name: `insert:${table}`, args: row as Record<string, unknown>, via });
    return c;
  });
  c.single = vi.fn(async () => (table === 'photo_jobs' ? { data: { id: jobId, ledger_id: ledgerId, item_id: itemId }, error: null } : { data: null, error: null }));
  c.maybeSingle = vi.fn(async () => {
    if (table === 'items') return { data: itemRow, error: null };
    if (table === 'item_photos') return { data: photoRow, error: null };
    if (table === 'ledgers') return { data: { cover_credits: 2 }, error: null };
    return { data: null, error: null };
  });
  return c;
}

function client(via: 'session' | 'admin') {
  return {
    from: (table: string) => query(table, via),
    rpc: vi.fn(async (name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }> => {
      events.push(name);
      calls.push({ name, args, via });
      if (via === 'session' && SERVICE_ONLY.has(name)) return { data: null, error: { message: 'permission denied' } };
      if (name === 'consume_ledger_credit') return { data: consumeResult, error: null };
      if (name === 'claim_cover_job') return { data: [{ id: jobId, ledger_id: ledgerId, item_id: itemId, status: 'running' }], error: null };
      if (name === 'insert_cover_photo') return { data: newPhotoId, error: null };
      if (name === 'finish_cover_job') return { data: args.p_ok ? finishOk : true, error: null };
      if (name === 'refund_ledger_credit') return { data: true, error: null };
      return { data: null, error: null };
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  events = [];
  calls = [];
  consumeResult = true;
  finishOk = true;
  itemRow = { id: itemId, ledger_id: ledgerId };
  photoRow = { id: photoId, item_id: itemId, ledger_id: ledgerId, storage_path: `${ledgerId}/${itemId}/orig-1.jpg` };
  getRouteSession.mockResolvedValue({ user: { id: 'u', email: 'a@b.c' }, ledgerId, ledger: { id: ledgerId, cover_credits: 3 } });
  createClient.mockImplementation(async () => client('session'));
  createAdminClient.mockImplementation(() => client('admin'));
  storage.downloadBuffer.mockImplementation(async () => { events.push('download'); return Buffer.from([1]); });
  generateCoverImage.mockImplementation(async () => { events.push('ai'); return { image: Buffer.from([2]), model: 'gemini-2.5-flash-image' }; });
  normalizeCover.mockImplementation(async () => { events.push('sharp'); return { jpeg: Buffer.from([3]), thumb: Buffer.from([4]), width: 10, height: 10 }; });
  storage.uploadBuffer.mockImplementation(async (key: string) => { events.push(`upload:${key.includes('thumb-cover') ? 'thumb' : 'cover'}`); });
  storage.deleteObjects.mockImplementation(async () => { events.push('delete-objects'); });
  storage.createSignedReadUrls.mockResolvedValue({});
});

const run = (body: unknown = { itemId, sourcePhotoId: photoId, preset: 'linen' }) =>
  POST(new NextRequest('http://localhost/api/photos/cover', { method: 'POST', body: JSON.stringify(body) }));

describe('POST /api/photos/cover', () => {
  it('debits before the AI call and inserts the cover only after it (debit -> AI -> insert -> finish)', async () => {
    const res = await run();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ photoId: newPhotoId, preset: 'linen', jobId });
    const order = ['admin:insert:photo_jobs', 'consume_ledger_credit', 'claim_cover_job', 'download', 'ai', 'sharp', 'insert_cover_photo', 'finish_cover_job'];
    const idx = order.map((e) => events.indexOf(e));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(events.indexOf('upload:cover')).toBeLessThan(events.indexOf('insert_cover_photo'));
    expect(events.indexOf('upload:thumb')).toBeLessThan(events.indexOf('insert_cover_photo'));
    expect(calls.find((c) => c.name === 'insert:photo_jobs')?.args).toEqual({
      ledger_id: ledgerId, item_id: itemId, job_kind: 'cover', payload: { sourcePhotoId: photoId, preset: 'linen' },
    });
    expect(calls.find((c) => c.name === 'consume_ledger_credit')?.args).toEqual({ p_ledger_id: ledgerId, p_kind: 'cover', p_ref_id: jobId, p_amount: 1 });
    const insert = calls.find((c) => c.name === 'insert_cover_photo')!.args;
    expect(insert).toMatchObject({ p_job_id: jobId, p_source_id: photoId, p_background: 'linen' });
    expect(String(insert.p_path)).toMatch(new RegExp(`^${ledgerId}/${itemId}/cover-.+\\.jpg$`));
    expect(String(insert.p_thumb_path)).toMatch(new RegExp(`^${ledgerId}/${itemId}/thumb-cover-.+\\.webp$`));
    expect(calls.find((c) => c.name === 'finish_cover_job')?.args).toMatchObject({ p_ok: true, p_result: { photoId: newPhotoId, preset: 'linen' } });
  });

  it('runs claim/finish/refund/insert_cover_photo only on the service-role client', async () => {
    generateCoverImage.mockRejectedValueOnce(new Error('model down'));
    await run();
    await run();
    for (const c of calls) {
      if (SERVICE_ONLY.has(c.name) || c.name === 'insert:photo_jobs') expect(c.via).toBe('admin');
      else expect(c.via).toBe('session');
    }
    const used = new Set(calls.map((c) => c.name));
    for (const n of SERVICE_ONLY) expect(used.has(n)).toBe(true);
  });

  it('returns 402 at zero cover credits, closes the job, and never calls the AI', async () => {
    consumeResult = false;
    const res = await run();
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ error: 'Out of cover credits' });
    expect(generateCoverImage).not.toHaveBeenCalled();
    expect(calls.find((c) => c.name === 'finish_cover_job')).toMatchObject({
      via: 'admin', args: { p_job_id: jobId, p_ok: false, p_result: null, p_error: 'Out of cover credits' },
    });
    expect(events).not.toContain('claim_cover_job');
    expect(events).not.toContain('refund_ledger_credit');
  });

  it('on failure marks the job failed FIRST, then refunds, then deletes uploads', async () => {
    calls = [];
    const failingInsert = client('admin');
    failingInsert.rpc.mockImplementation(async (name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }> => {
      events.push(name);
      calls.push({ name, args, via: 'admin' });
      if (name === 'claim_cover_job') return { data: [{ id: jobId, ledger_id: ledgerId }], error: null };
      if (name === 'insert_cover_photo') return { data: null, error: { message: 'boom' } };
      return { data: true, error: null };
    });
    createAdminClient.mockImplementation(() => failingInsert);
    const res = await run();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toMatchObject({ error: 'Cover generation failed. Try again.', refunded: true });
    const finish = events.indexOf('finish_cover_job');
    const refund = events.indexOf('refund_ledger_credit');
    expect(finish).toBeGreaterThan(-1);
    expect(refund).toBeGreaterThan(finish);
    expect(events.indexOf('delete-objects')).toBeGreaterThan(refund);
    expect(calls.find((c) => c.name === 'finish_cover_job')?.args).toMatchObject({ p_ok: false, p_result: null });
    expect(calls.find((c) => c.name === 'refund_ledger_credit')?.args).toMatchObject({ p_ledger_id: ledgerId, p_kind: 'cover', p_ref_id: jobId });
  });

  it('when finish_cover_job returns false: no result, uploads deleted, cover retired, credit refunded', async () => {
    finishOk = false;
    const res = await run();
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.photoId).toBeUndefined();
    expect(body.photo).toBeUndefined();
    expect(storage.deleteObjects).toHaveBeenCalledTimes(1);
    const deleted = storage.deleteObjects.mock.calls[0][0] as string[];
    expect(deleted.sort()).toEqual([
      expect.stringMatching(/\/cover-.+\.jpg$/),
      expect.stringMatching(/\/thumb-cover-.+\.webp$/),
    ]);
    expect(calls.find((c) => c.name === 'undo_cover_photo')).toMatchObject({ via: 'session', args: { p_item_id: itemId, p_photo_id: newPhotoId } });
    const finishes = calls.filter((c) => c.name === 'finish_cover_job').map((c) => c.args.p_ok);
    expect(finishes).toEqual([true, false]);
    expect(events.indexOf('refund_ledger_credit')).toBeGreaterThan(events.lastIndexOf('finish_cover_job'));
  });

  it('rejects an item outside the workspace before any service-role call', async () => {
    itemRow = null;
    expect((await run()).status).toBe(404);
    expect(calls.filter((c) => c.via === 'admin')).toHaveLength(0);
  });

  it('rejects a source photo from another item/workspace before any service-role call', async () => {
    photoRow = { id: photoId, item_id: itemId, ledger_id: '22222222-2222-4222-8222-222222222222', storage_path: 'x/y.jpg' };
    expect((await run()).status).toBe(404);
    expect(calls.filter((c) => c.via === 'admin')).toHaveLength(0);
    expect(generateCoverImage).not.toHaveBeenCalled();
  });

  it('rejects signed-out callers and bad presets', async () => {
    expect((await run({ itemId, sourcePhotoId: photoId, preset: 'neon' })).status).toBe(400);
    getRouteSession.mockResolvedValue(null);
    expect((await run()).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});
