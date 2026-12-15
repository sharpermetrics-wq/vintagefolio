import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDb, type Claims } from '../test/sql-harness';

type Db = Awaited<ReturnType<typeof startDb>>;

const A: Claims = { sub: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com' };
const B: Claims = { sub: '22222222-2222-4222-8222-222222222222', email: 'bob@example.com' };
const C: Claims = { sub: '33333333-3333-4333-8333-333333333333', email: 'carol@example.com' };

describe('VintageFolio v1 migration — tenancy, RLS, credits, storage', () => {
  let db: Db;
  let ledgerA: string;
  let ledgerB: string;
  let itemA: string;
  let itemB: string;
  const q = async (sql: string, params: unknown[] = []) => (await db.client.query(sql, params)).rows;

  beforeAll(async () => {
    db = await startDb();
    await db.client.query(
      `insert into auth.users values ($1,$2),($3,$4),($5,$6)`,
      [A.sub, A.email, B.sub, B.email, C.sub, C.email]
    );
  }, 180_000);

  afterAll(async () => db?.stop(), 60_000);

  it('ensure_ledger_membership provisions one private workspace per user (free plan, 5 scans, 2 covers)', async () => {
    ledgerA = await db.as(A, async () => (await q(`select public.ensure_ledger_membership('CAD','EBAY_CA') id`))[0].id);
    const again = await db.as(A, async () => (await q(`select public.ensure_ledger_membership() id`))[0].id);
    ledgerB = await db.as(B, async () => (await q(`select public.ensure_ledger_membership() id`))[0].id);
    expect(again).toBe(ledgerA);
    expect(ledgerB).not.toBe(ledgerA);
    const [la] = await q(`select * from public.ledgers where id = $1`, [ledgerA]);
    expect(la).toMatchObject({ currency: 'CAD', ebay_marketplace: 'EBAY_CA', plan: 'free', scan_credits: 5, cover_credits: 2, sku_prefix: 'VF' });
    const [lb] = await q(`select * from public.ledgers where id = $1`, [ledgerB]);
    expect(lb).toMatchObject({ currency: 'USD', ebay_marketplace: 'EBAY_US' });
  });

  it('anonymous callers cannot provision a ledger', async () => {
    await expect(db.as({ sub: '', email: '' }, () => q(`select public.ensure_ledger_membership()`))).rejects.toThrow();
  });

  it('pending email invite joins the existing ledger instead of creating a new one', async () => {
    await q(`insert into public.ledger_members (ledger_id, email, role) values ($1, $2, 'member')`, [ledgerA, C.email]);
    const lc = await db.as(C, async () => (await q(`select public.ensure_ledger_membership() id`))[0].id);
    expect(lc).toBe(ledgerA);
    const [m] = await q(`select user_id from public.ledger_members where ledger_id=$1 and email=$2`, [ledgerA, C.email]);
    expect(m.user_id).toBe(C.sub);
  });

  it('items are isolated between tenants (select/insert/update/delete)', async () => {
    itemA = await db.as(A, async () =>
      (await q(`insert into public.items (ledger_id, item_number, title) values ($1,'VF-0001','Pyrex bowl') returning id`, [ledgerA]))[0].id);
    itemB = await db.as(B, async () =>
      (await q(`insert into public.items (ledger_id, item_number, title) values ($1,'VF-0001','Pyrex mixing bowl') returning id`, [ledgerB]))[0].id);

    const seenByA = await db.as(A, () => q(`select id from public.items`));
    expect(seenByA.map((r) => r.id)).toEqual([itemA]);
    const seenByC = await db.as(C, () => q(`select id from public.items`));
    expect(seenByC.map((r) => r.id)).toEqual([itemA]); // invited member sees A's ledger

    await expect(db.as(A, () => q(`insert into public.items (ledger_id, item_number) values ($1,'X')`, [ledgerB]))).rejects.toThrow(/row-level security/);
    const upd = await db.as(A, () => q(`update public.items set title='pwned' where id=$1 returning id`, [itemB]));
    expect(upd).toHaveLength(0);
    const del = await db.as(A, () => q(`delete from public.items where id=$1 returning id`, [itemB]));
    expect(del).toHaveLength(0);
    // Moving an own item into another tenant's ledger is blocked by WITH CHECK.
    await expect(db.as(A, () => q(`update public.items set ledger_id=$1 where id=$2`, [ledgerB, itemA]))).rejects.toThrow(/row-level security/);
  });

  it('photos/comps cannot attach to another tenant\'s item', async () => {
    await expect(db.as(A, () =>
      q(`insert into public.item_photos (item_id, ledger_id, storage_path) values ($1,$2,$3)`, [itemB, ledgerA, `${ledgerA}/x.jpg`])
    )).rejects.toThrow(/row-level security/);
    await expect(db.as(A, () =>
      q(`insert into public.comps (item_id, ledger_id, title, price) values ($1,$2,'c',1)`, [itemB, ledgerA])
    )).rejects.toThrow(/row-level security/);
    await db.as(A, () =>
      q(`insert into public.item_photos (item_id, ledger_id, storage_path, is_cover, dhash) values ($1,$2,$3,true,'00ff00ff00ff00ff')`, [itemA, ledgerA, `${ledgerA}/${itemA}/a.jpg`]));
  });

  it('owners edit shop settings; plan and credits are not client-writable', async () => {
    await db.as(A, () => q(`update public.ledgers set name='Alice Vintage', sku_prefix='AV', location_label='Toronto' where id=$1`, [ledgerA]));
    const [l] = await q(`select name, sku_prefix from public.ledgers where id=$1`, [ledgerA]);
    expect(l).toEqual({ name: 'Alice Vintage', sku_prefix: 'AV' });
    await expect(db.as(A, () => q(`update public.ledgers set scan_credits=999 where id=$1`, [ledgerA]))).rejects.toThrow(/permission denied/);
    await expect(db.as(A, () => q(`update public.ledgers set plan='pro' where id=$1`, [ledgerA]))).rejects.toThrow(/permission denied/);
    // Non-owner member cannot edit settings; other tenants cannot see the ledger.
    const byMember = await db.as(C, () => q(`update public.ledgers set name='x' where id=$1 returning id`, [ledgerA]));
    expect(byMember).toHaveLength(0);
    const byB = await db.as(B, () => q(`select id from public.ledgers where id=$1`, [ledgerA]));
    expect(byB).toHaveLength(0);
    await expect(db.as(A, () => q(`update public.ledgers set sku_prefix='bad-prefix!' where id=$1`, [ledgerA]))).rejects.toThrow(/check constraint/);
    await expect(db.as(A, () => q(`insert into public.credit_events (ledger_id, credit_kind, event_type, delta) values ($1,'scan','grant',100)`, [ledgerA]))).rejects.toThrow(/permission denied/);
  });

  it('scan credits: debit is idempotent per job, exhausts at 0, cross-tenant forbidden', async () => {
    const jobs: string[] = [];
    for (let i = 0; i < 6; i++) {
      jobs.push(await db.as(A, async () =>
        (await q(`insert into public.research_jobs (ledger_id, item_id, mode) values ($1,$2,'fast') returning id`, [ledgerA, itemA]))[0].id));
    }
    const consume = (job: string) => db.as(A, async () =>
      (await q(`select public.consume_ledger_credit($1,'scan',$2,1) ok`, [ledgerA, job]))[0].ok);
    expect(await consume(jobs[0])).toBe(true);
    expect(await consume(jobs[0])).toBe(true); // same job: no double charge
    let [l] = await q(`select scan_credits from public.ledgers where id=$1`, [ledgerA]);
    expect(l.scan_credits).toBe(4);
    for (const j of jobs.slice(1, 5)) expect(await consume(j)).toBe(true);
    expect(await consume(jobs[5])).toBe(false); // out of credits -> app returns 402
    [l] = await q(`select scan_credits from public.ledgers where id=$1`, [ledgerA]);
    expect(l.scan_credits).toBe(0);
    await expect(db.as(B, () => q(`select public.consume_ledger_credit($1,'scan',null,1)`, [ledgerA]))).rejects.toThrow(/Forbidden/);
  });

  it('refunds: clients only for failed jobs, once; service role can refund', async () => {
    const [job] = await q(`select ref_id from public.credit_events where ledger_id=$1 and event_type='debit' order by created_at limit 1`, [ledgerA]);
    const refund = (claims: Claims | 'service') => db.as(claims, async () =>
      (await q(`select public.refund_ledger_credit($1,'scan',$2,'boom') ok`, [ledgerA, job.ref_id]))[0].ok);

    expect(await refund(A)).toBe(false); // job is still queued -> no self-service refund
    await db.as(A, async () => {
      await q(`select * from public.claim_research_job($1,'gemini')`, [job.ref_id]);
      await q(`select public.finish_research_job($1,false,null,'Gemini 500','deepseek')`, [job.ref_id]);
    });
    const [rj] = await q(`select status, engine, error from public.research_jobs where id=$1`, [job.ref_id]);
    expect(rj).toEqual({ status: 'failed', engine: 'deepseek', error: 'Gemini 500' });
    await expect(refund(B)).rejects.toThrow(/Forbidden/);
    expect(await refund(A)).toBe(true);
    expect(await refund(A)).toBe(false); // refund is one-shot
    const [l] = await q(`select scan_credits from public.ledgers where id=$1`, [ledgerA]);
    expect(l.scan_credits).toBe(1);

    // A successful job can never be self-refunded.
    const [ok] = await q(`select ref_id from public.credit_events where ledger_id=$1 and event_type='debit' and ref_id<>$2 limit 1`, [ledgerA, job.ref_id]);
    await db.as(A, async () => {
      await q(`select * from public.claim_research_job($1)`, [ok.ref_id]);
      await q(`select public.finish_research_job($1,true,'{}'::jsonb,null,'gemini')`, [ok.ref_id]);
    });
    expect(await db.as(A, async () => (await q(`select public.refund_ledger_credit($1,'scan',$2) ok`, [ledgerA, ok.ref_id]))[0].ok)).toBe(false);
    expect(await db.as('service', async () => (await q(`select public.refund_ledger_credit($1,'scan',$2) ok`, [ledgerA, ok.ref_id]))[0].ok)).toBe(true);
  });

  it('research jobs of another tenant cannot be claimed or finished', async () => {
    const jobB = await db.as(B, async () =>
      (await q(`insert into public.research_jobs (ledger_id, item_id, mode) values ($1,$2,'detailed') returning id`, [ledgerB, itemB]))[0].id);
    const claimed = await db.as(A, () => q(`select * from public.claim_research_job($1)`, [jobB]));
    expect(claimed).toHaveLength(0);
    const seen = await db.as(A, () => q(`select id from public.research_jobs where id=$1`, [jobB]));
    expect(seen).toHaveLength(0);
  });

  it('storage: item-photos is private and objects are confined to {ledgerId}/...', async () => {
    const [bucket] = await q(`select public from storage.buckets where id='item-photos'`);
    expect(bucket.public).toBe(false);
    await db.as(A, () => q(`insert into storage.objects (bucket_id, name) values ('item-photos', $1)`, [`${ledgerA}/${itemA}/1.jpg`]));
    await expect(db.as(A, () => q(`insert into storage.objects (bucket_id, name) values ('item-photos', $1)`, [`${ledgerB}/steal.jpg`]))).rejects.toThrow(/row-level security/);
    await expect(db.as(A, () => q(`insert into storage.objects (bucket_id, name) values ('item-photos', 'loose.jpg')`))).rejects.toThrow(/row-level security/);
    await expect(db.as(A, () => q(`insert into storage.objects (bucket_id, name) values ('item-photos', 'items/abc/1.jpg')`))).rejects.toThrow(/row-level security/);
    await db.as(B, () => q(`insert into storage.objects (bucket_id, name) values ('item-photos', $1)`, [`${ledgerB}/${itemB}/1.jpg`]));
    const seenByA = await db.as(A, () => q(`select name from storage.objects`));
    expect(seenByA.map((r) => r.name)).toEqual([`${ledgerA}/${itemA}/1.jpg`]);
    const delByA = await db.as(A, () => q(`delete from storage.objects where name like $1 returning id`, [`${ledgerB}/%`]));
    expect(delByA).toHaveLength(0);
    await expect(db.as(A, () => q(`update storage.objects set name=$1 where name=$2`, [`${ledgerB}/moved.jpg`, `${ledgerA}/${itemA}/1.jpg`]))).rejects.toThrow(/row-level security/);
  });

  it('duplicate finders never leak across tenants', async () => {
    await db.as(B, () =>
      q(`insert into public.item_photos (item_id, ledger_id, storage_path, dhash) values ($1,$2,$3,'00ff00ff00ff00ff')`, [itemB, ledgerB, `${ledgerB}/${itemB}/b.jpg`]));
    const photos = await db.as(A, () => q(`select item_id from public.find_similar_photos(array['00ff00ff00ff00ff'])`));
    expect(photos.map((r) => r.item_id)).toEqual([itemA]);
    const items = await db.as(A, () => q(`select item_id from public.find_similar_items('Pyrex mixing bowl')`));
    expect(items.map((r) => r.item_id)).toEqual([itemA]);
  });

  it('photo worker: enqueue via RLS; insert_post_ready_photo enforces ledger-prefixed paths', async () => {
    await expect(db.as(A, () => q(`insert into public.photo_jobs (ledger_id, item_id) values ($1,$2)`, [ledgerA, itemB]))).rejects.toThrow(/row-level security/);
    await db.as(A, () => q(`insert into public.photo_jobs (ledger_id, item_id, payload) values ($1,$2,'{}')`, [ledgerA, itemA]));
    await expect(db.as(A, () => q(`select * from public.claim_next_photo_job()`))).rejects.toThrow(/permission denied/);
    const [job] = await db.as('service', () => q(`select id, claimed_at::text from public.claim_next_photo_job()`));
    const [src] = await q(`select id from public.item_photos where item_id=$1 and kind='original'`, [itemA]);
    await expect(db.as('service', () =>
      q(`select public.insert_post_ready_photo($1,$2,$3,$4,'{"engine":"t"}')`, [job.id, job.claimed_at, src.id, `${itemA}/enh.jpg`])
    )).rejects.toThrow(/must start with ledger_id/);
    const [r] = await db.as('service', () =>
      q(`select public.insert_post_ready_photo($1,$2,$3,$4,'{"engine":"t"}') ok`, [job.id, job.claimed_at, src.id, `${ledgerA}/${itemA}/enh.jpg`]));
    expect(r.ok).toBe(true);
    const ph = await q(`select storage_path, kind, is_cover, sort_order from public.item_photos where item_id=$1 and deleted_at is null order by sort_order`, [itemA]);
    expect(ph).toEqual([
      { storage_path: `${ledgerA}/${itemA}/a.jpg`, kind: 'original', is_cover: false, sort_order: 0 },
      { storage_path: `${ledgerA}/${itemA}/enh.jpg`, kind: 'enhanced', is_cover: true, sort_order: 1 },
    ]);
    await expect(db.as(A, () => q(`select public.insert_post_ready_photo($1,$2,$3,$4,'{}')`, [job.id, job.claimed_at, src.id, `${ledgerA}/z.jpg`]))).rejects.toThrow(/permission denied/);
  });

  it('listing drafts: optimistic save scoped to ledger + rewrite undo', async () => {
    const save = (claims: Claims, ledger: string, expected: object, drafts: object) => db.as(claims, async () =>
      (await q(`select public.save_listing_drafts($1,$2,$3::jsonb,$4::jsonb) ok`, [itemA, ledger, JSON.stringify(expected), JSON.stringify(drafts)]))[0].ok);
    expect(await save(B, ledgerA, {}, { ebay: { title: 'x' } })).toBe(false);
    const v1 = { generated_at: '1', ebay: { title: 'one' } };
    expect(await save(A, ledgerA, {}, v1)).toBe(true);
    expect(await save(A, ledgerA, {}, v1)).toBe(false); // stale expected
    const v2 = { generated_at: '2', ebay: { title: 'two' } };
    expect(await save(A, ledgerA, v1, v2)).toBe(true);
    const [it2] = await q(`select listing_rewrite from public.items where id=$1`, [itemA]);
    const undone = await db.as(A, async () =>
      (await q(`select public.undo_listing_rewrite($1,$2,$3,'ebay',$4::jsonb) ok`, [itemA, ledgerA, it2.listing_rewrite.token, JSON.stringify(v1.ebay)]))[0].ok);
    expect(undone).toBe(true);
    const [it3] = await q(`select listing_drafts from public.items where id=$1`, [itemA]);
    expect(it3.listing_drafts.ebay).toEqual({ title: 'one' });
  });
});
