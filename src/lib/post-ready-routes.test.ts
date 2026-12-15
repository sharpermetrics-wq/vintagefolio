import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/photos/post-ready/route';
import { POST as undo } from '@/app/api/photos/post-ready/undo/route';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient }));

const itemId = 'b6846ae1-7b74-46cd-9b07-1ffa3865e2da';
const jobId = '54a612b9-29cc-4885-a50e-e05e5344e087';
const origin = 'http://localhost/api/photos/post-ready';
const item = { id: itemId, ledger_id: 'ledger' };
const { wakePhotoWorker } = vi.hoisted(() => ({ wakePhotoWorker: vi.fn(async () => true) }));
vi.mock('@/lib/photo-worker-wake', () => ({ wakePhotoWorker }));

function post(id: unknown = itemId) {
  return new NextRequest(origin, { method: 'POST', body: JSON.stringify({ itemId: id }) });
}

function chain() {
  return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(), insert: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(), single: vi.fn() };
}

let items: ReturnType<typeof chain>;
let jobs: ReturnType<typeof chain>;
let db: ReturnType<typeof mockDb>;
function mockDb() {
  return {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user' } } }) },
    from: vi.fn(table => table === 'items' ? items : jobs), rpc: vi.fn(),
    storage: { from: vi.fn() },
  };
}
beforeEach(() => {
  wakePhotoWorker.mockClear();
  items = chain(); jobs = chain(); db = mockDb();
  items.maybeSingle.mockResolvedValue({ data: item });
  createClient.mockResolvedValue(db);
});

it('rejects unauthenticated requests on both routes and status', async () => {
  db.auth.getUser.mockResolvedValue({ data: { user: null } });
  expect((await POST(post())).status).toBe(401);
  expect((await undo(post())).status).toBe(401);
  expect((await GET(new NextRequest(`${origin}?itemId=${itemId}`))).status).toBe(401);
  expect(db.from).not.toHaveBeenCalled();
});

it('rejects invalid and inaccessible item IDs before writes', async () => {
  expect((await POST(post('bad'))).status).toBe(400);
  items.maybeSingle.mockResolvedValue({ data: null });
  expect((await POST(post())).status).toBe(404);
  expect((await undo(post())).status).toBe(404);
  expect(jobs.insert).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
});

it('queues using the item’s ledger and returns 202 with the job ID', async () => {
  jobs.single.mockResolvedValue({ data: { id: jobId } });
  const response = await POST(post());
  expect(items.is).toHaveBeenCalledWith('deleted_at', null);
  expect(jobs.insert).toHaveBeenCalledWith({ ledger_id: item.ledger_id, item_id: itemId });
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ jobId });
});

it('reuses an active job when a concurrent enqueue hits the unique index', async () => {
  jobs.single.mockResolvedValue({ error: { code: '23505' } });
  jobs.maybeSingle.mockResolvedValue({ data: { id: jobId } });
  const response = await POST(post());
  expect(jobs.in).toHaveBeenCalledWith('status', ['queued', 'running']);
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ jobId });
});

it('returns an uncached status scoped to the authorized item and job', async () => {
  const job = { id: jobId, status: 'done' };
  jobs.maybeSingle.mockResolvedValue({ data: job });
  const response = await GET(new NextRequest(`${origin}?itemId=${itemId}&jobId=${jobId}`));
  // Cover jobs share photo_jobs; the post-ready poller only ever sees 'enhance' jobs.
  expect(jobs.eq.mock.calls).toEqual([['item_id', itemId], ['ledger_id', item.ledger_id], ['job_kind', 'enhance'], ['id', jobId]]);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({ job });
});

it('returns a fresh signed gallery without a job lookup', async () => {
  const rows = [
    { id: 'original', storage_path: 'ledger/item/original.jpg', thumb_path: 'ledger/item/thumb-original.webp' },
    { id: 'copy', storage_path: 'ledger/item/postready.jpg', thumb_path: null },
  ];
  const signedPaths = ['ledger/item/original.jpg', 'ledger/item/thumb-original.webp', 'ledger/item/postready.jpg'];
  const photos = chain();
  photos.order.mockReturnValueOnce(photos).mockReturnValueOnce(photos).mockResolvedValueOnce({ data: rows });
  db.from.mockImplementation(table => table === 'items' ? items : photos);
  const createSignedUrls = vi.fn().mockResolvedValue({ data: signedPaths.map(path => ({ path, signedUrl: `signed:${path}` })) });
  db.storage.from.mockReturnValue({ createSignedUrls });
  const response = await GET(new NextRequest(`${origin}?itemId=${itemId}&photos=1`));
  expect(photos.is).toHaveBeenCalledWith('deleted_at', null);
  expect(photos.order.mock.calls).toEqual([['sort_order'], ['created_at'], ['id']]);
  expect(createSignedUrls).toHaveBeenCalledWith(signedPaths, 3600);
  // Full-res for detail/share; grid URL prefers the 400px thumbnail.
  expect(await response.json()).toEqual({ photos: [
    { ...rows[0], signed_url: 'signed:ledger/item/original.jpg', thumb_url: 'signed:ledger/item/thumb-original.webp' },
    { ...rows[1], signed_url: 'signed:ledger/item/postready.jpg', thumb_url: 'signed:ledger/item/postready.jpg' },
  ] });
});

it('wakes the photo worker after queueing, and not when queueing fails', async () => {
  jobs.single.mockResolvedValue({ data: { id: jobId } });
  await POST(post());
  expect(wakePhotoWorker).toHaveBeenCalledTimes(1);
  wakePhotoWorker.mockClear();
  jobs.single.mockResolvedValue({ error: { code: 'XX000' } });
  expect((await POST(post())).status).toBe(500);
  expect(wakePhotoWorker).not.toHaveBeenCalled();
});

it('undo delegates to the atomic RPC and reports a conflict while processing', async () => {
  db.rpc.mockResolvedValueOnce({ error: { code: '55P03' } }).mockResolvedValueOnce({ error: null });
  expect((await undo(post())).status).toBe(409);
  const response = await undo(post());
  expect(db.rpc).toHaveBeenCalledWith('undo_post_ready_photos', { p_item_id: itemId });
  expect(await response.json()).toEqual({ ok: true });
});
