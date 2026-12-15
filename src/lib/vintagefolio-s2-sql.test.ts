import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATION, MIGRATION_S2, startDb, type Claims } from '../test/sql-harness';

type Db = Awaited<ReturnType<typeof startDb>>;

const A: Claims = { sub: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com' };
const B: Claims = { sub: '22222222-2222-4222-8222-222222222222', email: 'bob@example.com' };

describe('VintageFolio S2 migration — thumbs, job kinds, AI cover, server-only lifecycle', () => {
  let db: Db;
  let ledgerA: string;
  let ledgerB: string;
  let itemA: string;
  let itemB: string;
  let origA: string; // first original (initial cover)
  let sideA: string; // second original (used as AI cover source)
  const q = async (sql: string, params: unknown[] = []) => (await db.client.query(sql, params)).rows;
  const svc = <T>(fn: () => Promise<T>) => db.as('service', fn);

  const newCoverJob = async (ledger: string, item: string, source: string, preset = 'linen') =>
    (await svc(() => q(
      `insert into public.photo_jobs (ledger_id, item_id, job_kind, payload)
       values ($1,$2,'cover',jsonb_build_object('sourcePhotoId',$3::text,'preset',$4::text)) returning id`,
      [ledger, item, source, preset]
    )))[0].id as string;

  beforeAll(async () => {
    db = await startDb([MIGRATION, MIGRATION_S2]);
    await db.client.query(`insert into auth.users values ($1,$2),($3,$4)`, [A.sub, A.email, B.sub, B.email]);
    ledgerA = await db.as(A, async () => (await q(`select public.ensure_ledger_membership() id`))[0].id);
    ledgerB = await db.as(B, async () => (await q(`select public.ensure_ledger_membership() id`))[0].id);
    itemA = await db.as(A, async () =>
      (await q(`insert into public.items (ledger_id, item_number, title) values ($1,'VF-0001','Fire-King mug') returning id`, [ledgerA]))[0].id);
    itemB = await db.as(B, async () =>
      (await q(`insert into public.items (ledger_id, item_number, title) values ($1,'VF-0001','Other') returning id`, [ledgerB]))[0].id);
    origA = await db.as(A, async () => (await q(
      `insert into public.item_photos (item_id, ledger_id, storage_path, thumb_path, sort_order, is_cover)
       values ($1,$2,$3,$4,0,true) returning id`,
      [itemA, ledgerA, `${ledgerA}/${itemA}/orig-1.jpg`, `${ledgerA}/${itemA}/thumb-1.webp`]))[0].id);
    sideA = await db.as(A, async () => (await q(
      `insert into public.item_photos (item_id, ledger_id, storage_path, sort_order) values ($1,$2,$3,1) returning id`,
      [itemA, ledgerA, `${ledgerA}/${itemA}/orig-2.jpg`]))[0].id);
  }, 180_000);

  afterAll(async () => db?.stop(), 60_000);

  it('thumb_path must be ledger-prefixed on item_photos and staged_photos', async () => {
    await expect(db.as(A, () => q(`update public.item_photos set thumb_path=$1 where id=$2`, [`${ledgerB}/x.webp`, origA])))
      .rejects.toThrow(/item_photos_thumb_path_ledger_check/);
    await expect(db.as(A, () => q(`update public.item_photos set thumb_path='thumbs/x.webp' where id=$1`, [origA])))
      .rejects.toThrow(/item_photos_thumb_path_ledger_check/);
    await db.as(A, () => q(`insert into public.staged_photos (ledger_id, storage_path, thumb_path) values ($1,$2,$3)`,
      [ledgerA, `${ledgerA}/staged/a.jpg`, `${ledgerA}/staged/thumb-a.webp`]));
    await db.as(A, () => q(`insert into public.staged_photos (ledger_id, storage_path) values ($1,$2)`, [ledgerA, `${ledgerA}/staged/b.jpg`]));
    await expect(db.as(A, () => q(`insert into public.staged_photos (ledger_id, storage_path, thumb_path) values ($1,$2,$3)`,
      [ledgerA, `${ledgerA}/staged/c.jpg`, `${ledgerB}/thumb-c.webp`]))).rejects.toThrow(/staged_photos_thumb_path_ledger_check/);
  });

  it('clients enqueue only enhance jobs; job_kind is not client-writable', async () => {
    await expect(db.as(A, () => q(`insert into public.photo_jobs (ledger_id, item_id, job_kind) values ($1,$2,'cover')`, [ledgerA, itemA])))
      .rejects.toThrow(/permission denied/);
    const [j] = await db.as(A, () => q(`insert into public.photo_jobs (ledger_id, item_id, payload) values ($1,$2,'{}') returning job_kind`, [ledgerA, itemA]));
    expect(j.job_kind).toBe('enhance');
    // One active job per (item, kind): a cover job can run alongside an enhance job, but not two covers.
    await newCoverJob(ledgerA, itemA, sideA);
    await expect(newCoverJob(ledgerA, itemA, sideA)).rejects.toThrow(/photo_jobs_item_active/);
    await expect(db.as(A, () => q(`insert into public.photo_jobs (ledger_id, item_id) values ($1,$2)`, [ledgerA, itemA])))
      .rejects.toThrow(/photo_jobs_item_active/);
  });

  it('claim_next_photo_job (Railway) ignores cover jobs', async () => {
    const first = await svc(() => q(`select id, job_kind from public.claim_next_photo_job()`));
    expect(first).toHaveLength(1);
    expect(first[0].job_kind).toBe('enhance');
    const second = await svc(() => q(`select id from public.claim_next_photo_job()`));
    expect(second).toHaveLength(0); // only a queued cover job remains
    const [cover] = await q(`select status from public.photo_jobs where job_kind='cover'`);
    expect(cover.status).toBe('queued');
  });

  it('insert_post_ready_photo accepts a ledger-prefixed thumb and refuses cover jobs', async () => {
    const [job] = await q(`select id, claimed_at::text from public.photo_jobs where job_kind='enhance' and status='running'`);
    await expect(svc(() => q(`select public.insert_post_ready_photo($1,$2,$3,$4,'{"engine":"t"}',$5)`,
      [job.id, job.claimed_at, origA, `${ledgerA}/${itemA}/postready-1.jpg`, `${ledgerB}/thumb.webp`]))).rejects.toThrow(/Thumb path must start with ledger_id/);
    const [r] = await svc(() => q(`select public.insert_post_ready_photo($1,$2,$3,$4,'{"engine":"t"}',$5) ok`,
      [job.id, job.claimed_at, origA, `${ledgerA}/${itemA}/postready-1.jpg`, `${ledgerA}/${itemA}/thumb-postready-1.webp`]));
    expect(r.ok).toBe(true);
    const [p] = await q(`select thumb_path, is_cover from public.item_photos where storage_path=$1`, [`${ledgerA}/${itemA}/postready-1.jpg`]);
    expect(p).toEqual({ thumb_path: `${ledgerA}/${itemA}/thumb-postready-1.webp`, is_cover: true });
    await svc(() => q(`update public.photo_jobs set status='done', finished_at=now() where id=$1`, [job.id]));

    const [cover] = await q(`select id from public.photo_jobs where job_kind='cover'`);
    await expect(svc(() => q(`select public.insert_post_ready_photo($1,now(),$2,$3,'{}')`, [cover.id, origA, `${ledgerA}/x.jpg`])))
      .rejects.toThrow(/Wrong photo job kind/);
  });

  it('job lifecycle RPCs are service-role only (no self-finish / self-refund)', async () => {
    const [cover] = await q(`select id from public.photo_jobs where job_kind='cover'`);
    const rj = await db.as(A, async () =>
      (await q(`insert into public.research_jobs (ledger_id, item_id, mode) values ($1,$2,'fast') returning id`, [ledgerA, itemA]))[0].id);
    const denied = [
      [`select * from public.claim_research_job($1)`, [rj]],
      [`select public.finish_research_job($1,false,null,'x')`, [rj]],
      [`select public.refund_ledger_credit($1,'scan',$2)`, [ledgerA, rj]],
      [`select * from public.claim_cover_job($1)`, [cover.id]],
      [`select public.finish_cover_job($1,false)`, [cover.id]],
      [`select public.refund_ledger_credit($1,'cover',$2)`, [ledgerA, cover.id]],
      [`select public.insert_cover_photo($1,$2,$3,null,'linen')`, [cover.id, sideA, `${ledgerA}/c.jpg`]],
    ] as const;
    for (const [sql, params] of denied) {
      await expect(db.as(A, () => q(sql, [...params]))).rejects.toThrow(/permission denied/);
    }
    // Debits stay client-callable (the server uses the user's session for consume).
    expect((await db.as(A, () => q(`select public.consume_ledger_credit($1,'scan',$2,1) ok`, [ledgerA, rj])))[0].ok).toBe(true);
    // finish_research_job now reports whether the job actually transitioned.
    await svc(() => q(`select * from public.claim_research_job($1)`, [rj]));
    expect((await svc(() => q(`select public.finish_research_job($1,true,'{}'::jsonb,null,'gemini') ok`, [rj])))[0].ok).toBe(true);
    expect((await svc(() => q(`select public.finish_research_job($1,false,null,'late') ok`, [rj])))[0].ok).toBe(false);
  });

  it('AI cover: debit, claim, insert non-destructively; finish is one-shot', async () => {
    const [cover] = await q(`select id from public.photo_jobs where job_kind='cover'`);
    expect((await db.as(A, () => q(`select public.consume_ledger_credit($1,'cover',$2,1) ok`, [ledgerA, cover.id])))[0].ok).toBe(true);
    const claimed = await svc(() => q(`select id, status from public.claim_cover_job($1)`, [cover.id]));
    expect(claimed).toEqual([{ id: cover.id, status: 'running' }]);
    expect(await svc(() => q(`select id from public.claim_cover_job($1)`, [cover.id]))).toHaveLength(0);

    const before = await q(`select id, storage_path from public.item_photos where item_id=$1 and deleted_at is null order by sort_order`, [itemA]);
    const [prevCover] = await q(`select id from public.item_photos where item_id=$1 and is_cover and deleted_at is null`, [itemA]);

    await expect(svc(() => q(`select public.insert_cover_photo($1,$2,$3,null,'neon')`, [cover.id, sideA, `${ledgerA}/c.jpg`])))
      .rejects.toThrow(/Invalid cover background preset/);
    await expect(svc(() => q(`select public.insert_cover_photo($1,$2,$3,null,'linen')`, [cover.id, sideA, `${ledgerB}/c.jpg`])))
      .rejects.toThrow(/Storage path must start with ledger_id/);
    const [{ id: photoId }] = await svc(() => q(`select public.insert_cover_photo($1,$2,$3,$4,'linen','{"model":"t"}') id`,
      [cover.id, sideA, `${ledgerA}/${itemA}/cover-1.jpg`, `${ledgerA}/${itemA}/thumb-cover-1.webp`]));

    const after = await q(`select id, storage_path, sort_order, is_cover, kind, background, source_photo_id, enhance_meta
      from public.item_photos where item_id=$1 and deleted_at is null order by sort_order`, [itemA]);
    expect(after[0]).toMatchObject({ id: photoId, sort_order: 0, is_cover: true, kind: 'enhanced', background: 'linen', source_photo_id: sideA });
    expect(after[0].enhance_meta).toMatchObject({ model: 't', previous_cover_id: prevCover.id });
    expect(after.filter((p) => p.is_cover)).toHaveLength(1);
    expect(after.slice(1).map((p) => p.storage_path)).toEqual(before.map((p) => p.storage_path)); // originals intact, shifted by 1

    expect((await svc(() => q(`select public.finish_cover_job($1,true,jsonb_build_object('photoId',$2::text)) ok`, [cover.id, photoId])))[0].ok).toBe(true);
    expect((await svc(() => q(`select public.finish_cover_job($1,false,null,'late') ok`, [cover.id])))[0].ok).toBe(false);
    const [done] = await q(`select status, result from public.photo_jobs where id=$1`, [cover.id]);
    expect(done).toEqual({ status: 'done', result: { photoId } });
    // A done cover job can never be refunded, even by the service role path's debit lookup reuse.
    expect((await svc(() => q(`select public.refund_ledger_credit($1,'cover',$2) ok`, [ledgerB, cover.id])))[0].ok).toBe(false);
  });

  it('undo_cover_photo restores the previous cover (not the AI source) and is tenant-scoped', async () => {
    const [ai] = await q(`select id, enhance_meta from public.item_photos where item_id=$1 and background is not null and deleted_at is null`, [itemA]);
    await expect(db.as(B, () => q(`select public.undo_cover_photo($1,$2)`, [itemA, ai.id]))).rejects.toThrow(/Item not found/);
    await expect(db.as(A, () => q(`select public.undo_cover_photo($1,$2)`, [itemB, ai.id]))).rejects.toThrow(/Item not found/);
    await db.as(A, () => q(`select public.undo_cover_photo($1,$2)`, [itemA, ai.id]));
    const rows = await q(`select id, sort_order, is_cover from public.item_photos where item_id=$1 and deleted_at is null order by sort_order`, [itemA]);
    expect(rows.map((r) => r.sort_order)).toEqual(rows.map((_, i) => i));
    expect(rows.filter((r) => r.is_cover).map((r) => r.id)).toEqual([ai.enhance_meta.previous_cover_id]);
    expect(rows.map((r) => r.id)).not.toContain(ai.id);
    const [gone] = await q(`select deleted_at is not null deleted from public.item_photos where id=$1`, [ai.id]);
    expect(gone.deleted).toBe(true);
  });

  it('cover refunds: failed cover job refunds once; cross-tenant ledger gets nothing', async () => {
    const job = await newCoverJob(ledgerA, itemA, origA, 'white');
    const credits = async () => (await q(`select cover_credits c from public.ledgers where id=$1`, [ledgerA]))[0].c as number;
    expect((await db.as(A, () => q(`select public.consume_ledger_credit($1,'cover',$2,1) ok`, [ledgerA, job])))[0].ok).toBe(true);
    expect(await credits()).toBe(0);
    // Free plan has 2 covers: a third job is refused (route returns 402).
    const job3 = await svc(async () => {
      await q(`update public.photo_jobs set status='failed', finished_at=now() where id=$1`, [job]);
      return (await q(`insert into public.photo_jobs (ledger_id, item_id, job_kind) values ($1,$2,'cover') returning id`, [ledgerA, itemA]))[0].id;
    });
    expect((await db.as(A, () => q(`select public.consume_ledger_credit($1,'cover',$2,1) ok`, [ledgerA, job3])))[0].ok).toBe(false);

    expect((await svc(() => q(`select public.refund_ledger_credit($1,'cover',$2,'gemini 500') ok`, [ledgerB, job])))[0].ok).toBe(false);
    expect((await svc(() => q(`select public.refund_ledger_credit($1,'scan',$2,'wrong kind') ok`, [ledgerA, job])))[0].ok).toBe(false);
    expect((await svc(() => q(`select public.refund_ledger_credit($1,'cover',$2,'gemini 500') ok`, [ledgerA, job])))[0].ok).toBe(true);
    expect((await svc(() => q(`select public.refund_ledger_credit($1,'cover',$2,'again') ok`, [ledgerA, job])))[0].ok).toBe(false);
    expect(await credits()).toBe(1);
  });
});
