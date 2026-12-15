-- VintageFolio Consumer v1 — Clean Multi-Tenant Initial Schema
-- Initial schema for a fresh Supabase project.

create extension if not exists pgcrypto;
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

-- ============================================================================
-- 1. WORKSPACES (LEDGERS) & MEMBERS
-- ============================================================================

create table public.ledgers (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'My VintageFolio',
  owner_user_id uuid references auth.users(id) on delete set null,
  -- User-editable shop settings
  sku_prefix text not null default 'VF'
    check (sku_prefix ~ '^[A-Za-z0-9]{1,8}$'),
  currency text not null default 'USD'
    check (currency in ('CAD', 'USD')),
  ebay_marketplace text not null default 'EBAY_US'
    check (ebay_marketplace in ('EBAY_CA', 'EBAY_US')),
  location_label text not null default '',
  -- Server-managed billing & credit metering (not directly writable by clients)
  plan text not null default 'free'
    check (plan in ('free', 'starter', 'pro')),
  scan_credits integer not null default 5 check (scan_credits >= 0),
  cover_credits integer not null default 2 check (cover_credits >= 0),
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  credits_reset_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.ledger_members (
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  email text not null check (email = lower(email)),
  role text not null default 'owner' check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (ledger_id, email)
);

create index idx_ledger_members_user_id on public.ledger_members (user_id);
create index idx_ledger_members_email on public.ledger_members (email);

-- ============================================================================
-- 2. AUTH & TENANT HELPERS
-- ============================================================================

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.current_user_email()
returns text language sql stable security definer set search_path = public as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

create or replace function public.is_ledger_member(target_ledger_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
    and exists (
      select 1 from public.ledger_members m
      where m.ledger_id = target_ledger_id
        and (
          m.user_id = auth.uid()
          or (m.user_id is null and m.email = public.current_user_email())
        )
    );
$$;

create or replace function public.is_ledger_owner(target_ledger_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
    and exists (
      select 1 from public.ledger_members m
      where m.ledger_id = target_ledger_id
        and m.role = 'owner'
        and m.user_id = auth.uid()
    );
$$;

-- Auto-provision a private workspace on first login (race-safe via advisory lock)
create or replace function public.ensure_ledger_membership(
  p_currency text default 'USD',
  p_marketplace text default 'EBAY_US'
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := public.current_user_email();
  v_ledger_id uuid;
  v_currency text := case when upper(coalesce(p_currency, '')) = 'CAD' then 'CAD' else 'USD' end;
  v_market text := case when upper(coalesce(p_marketplace, '')) = 'EBAY_CA' then 'EBAY_CA' else 'EBAY_US' end;
begin
  if v_uid is null or v_email = '' then
    raise exception 'Authentication required';
  end if;

  perform pg_advisory_xact_lock(hashtext('ensure_ledger:' || v_uid::text));

  -- 1. Existing membership by user_id
  select ledger_id into v_ledger_id
  from public.ledger_members
  where user_id = v_uid
  order by created_at asc
  limit 1;

  if v_ledger_id is not null then
    return v_ledger_id;
  end if;

  -- 2. Pending invite by email (backfill user_id)
  update public.ledger_members
  set user_id = v_uid
  where (ledger_id, email) = (
    select m.ledger_id, m.email from public.ledger_members m
    where m.email = v_email and m.user_id is null
    order by m.created_at asc limit 1
  )
  returning ledger_id into v_ledger_id;

  if v_ledger_id is not null then
    return v_ledger_id;
  end if;

  -- 3. Brand-new user: create private workspace with 5 free scans + 2 cover credits
  insert into public.ledgers (name, owner_user_id, currency, ebay_marketplace)
  values ('My VintageFolio', v_uid, v_currency, v_market)
  returning id into v_ledger_id;

  insert into public.ledger_members (ledger_id, user_id, email, role)
  values (v_ledger_id, v_uid, v_email, 'owner');

  return v_ledger_id;
end;
$$;

revoke all on function public.ensure_ledger_membership(text, text) from public;
grant execute on function public.ensure_ledger_membership(text, text) to authenticated;

-- ============================================================================
-- 3. CORE TABLES (ITEMS, PHOTOS, COMPS, STAGING)
-- ============================================================================

create table public.items (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  item_number text not null,
  title text not null default '',
  description text not null default '',
  date_listed date not null default current_date,
  purchase_price numeric(10, 2),
  asking_price numeric(10, 2),
  sold_date date,
  sold_price numeric(10, 2),
  sold_platform text,
  status text not null default 'unsold' check (status in ('unsold', 'sold')),
  storage_location text not null default '',
  condition_notes text not null default '',
  listed_on jsonb not null default '[]'::jsonb,
  assigned_aesthetic text,
  aesthetic_auto text,
  analysis_background text,
  analysis_estimated_price text,
  analysis_time_frame text,
  analysis_rating integer,
  analysis_profit_potential text,
  analysis_recommended_platform text,
  listing_drafts jsonb not null default '{}'::jsonb,
  listing_rewrite jsonb,
  content_hash text,
  staged boolean not null default false,
  is_draft boolean not null default false,
  batch_id uuid,
  created_by text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index idx_items_ledger_status
  on public.items (ledger_id, status, date_listed desc)
  where deleted_at is null;
create index idx_items_ledger_not_draft
  on public.items (ledger_id, status, date_listed desc)
  where deleted_at is null and is_draft = false;
create index idx_items_ledger_staged
  on public.items (ledger_id, created_at asc)
  where staged = true and deleted_at is null;
create index idx_items_stale_drafts
  on public.items (created_at)
  where is_draft = true;
create index idx_items_batch_drafts
  on public.items (batch_id, created_at)
  where is_draft = true and batch_id is not null;
create index idx_items_title_trgm
  on public.items using gin (lower(title) extensions.gin_trgm_ops)
  where deleted_at is null and is_draft = false;

create table public.item_photos (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  storage_path text not null,
  sort_order integer not null default 0,
  is_cover boolean not null default false,
  kind text not null default 'original' check (kind in ('original', 'enhanced')),
  background text check (background is null or background in ('linen', 'white', 'studio')),
  dhash text check (dhash is null or dhash ~ '^[0-9a-f]{16}$'),
  source_photo_id uuid references public.item_photos(id),
  enhance_meta jsonb,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create unique index idx_item_photos_item_path
  on public.item_photos (item_id, storage_path)
  where deleted_at is null;
create index idx_item_photos_item_order
  on public.item_photos (item_id, sort_order)
  where deleted_at is null;
create index idx_item_photos_dhash
  on public.item_photos (ledger_id, dhash)
  where dhash is not null and deleted_at is null;
create index idx_item_photos_unhashed
  on public.item_photos (created_at)
  where dhash is null and deleted_at is null;

create table public.comps (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  source text not null default 'eBay',
  title text not null,
  price numeric(10, 2) not null,
  currency text not null default 'USD' check (currency in ('CAD', 'USD')),
  original_price numeric(10, 2),
  original_currency text,
  condition text,
  url text,
  excluded boolean not null default false,
  exclude_reason text,
  captured_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index idx_comps_item_id
  on public.comps (item_id)
  where deleted_at is null;

create table public.staged_photos (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  storage_path text not null,
  original_filename text not null default '',
  captured_at timestamptz not null default now(),
  created_by text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index idx_staged_photos_ledger_captured
  on public.staged_photos (ledger_id, captured_at asc, created_at asc)
  where deleted_at is null;

-- ============================================================================
-- 4. JOB QUEUES & CREDIT AUDIT LOG
-- ============================================================================

create table public.research_jobs (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  item_id uuid references public.items(id) on delete cascade,
  kind text not null default 'research'
    check (kind in ('research', 'listing', 'sourcing')),
  mode text not null
    check (mode in ('fast', 'detailed', 'lightning')),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'done', 'failed')),
  engine text check (engine is null or engine in ('gemini', 'deepseek')),
  payload jsonb not null default '{}'::jsonb,
  result jsonb,
  error text,
  created_by text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz,
  constraint research_jobs_item_required_check check (kind = 'sourcing' or item_id is not null)
);

create index idx_research_jobs_item
  on public.research_jobs (item_id, created_at desc);

create table public.photo_jobs (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'done', 'failed')),
  payload jsonb,
  result jsonb,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz
);

create unique index photo_jobs_item_active
  on public.photo_jobs (item_id)
  where status in ('queued', 'running');
create index photo_jobs_item_latest
  on public.photo_jobs (item_id, created_at desc);

create table public.credit_events (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  credit_kind text not null check (credit_kind in ('scan', 'cover')),
  event_type text not null check (event_type in ('debit', 'refund', 'grant')),
  delta integer not null,
  ref_id uuid,
  note text,
  created_at timestamptz not null default now()
);

create unique index idx_credit_events_ref_unique
  on public.credit_events (ref_id, event_type)
  where ref_id is not null;
create index idx_credit_events_ledger
  on public.credit_events (ledger_id, created_at desc);

-- ============================================================================
-- 5. TRIGGERS
-- ============================================================================

create trigger trg_ledgers_updated_at
  before update on public.ledgers
  for each row execute function public.set_updated_at();

create trigger trg_items_updated_at
  before update on public.items
  for each row execute function public.set_updated_at();

create or replace function public.strip_research_job_payload_images()
returns trigger language plpgsql as $$
begin
  if new.status in ('done', 'failed') and new.payload ? 'imageDataUrls' then
    new.payload := new.payload - 'imageDataUrls';
  end if;
  return new;
end;
$$;

create trigger trg_strip_research_job_payload_images
  before update of status on public.research_jobs
  for each row execute function public.strip_research_job_payload_images();

create or replace function public.track_listing_rewrite()
returns trigger language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if new.listing_drafts is not distinct from old.listing_drafts then
    new.listing_rewrite := old.listing_rewrite;
  elsif new.listing_drafts ->> 'generated_at' is not null
    and (new.listing_drafts ->> 'generated_at') is distinct from (old.listing_drafts ->> 'generated_at') then
    new.listing_rewrite := jsonb_build_object('token', gen_random_uuid(), 'before', old.listing_drafts);
  else
    new.listing_rewrite := null;
  end if;
  return new;
end;
$$;
revoke all on function public.track_listing_rewrite() from public, anon, authenticated, service_role;

create trigger trg_items_listing_rewrite
  before update of listing_drafts, listing_rewrite on public.items
  for each row execute function public.track_listing_rewrite();

-- ============================================================================
-- 6. RPCs — CREDITS, RESEARCH, LISTINGS, DUPES, PHOTO WORKER
-- ============================================================================

create or replace function public.consume_ledger_credit(
  p_ledger_id uuid,
  p_kind text,
  p_ref_id uuid default null,
  p_amount integer default 1
)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_bal integer;
begin
  if p_kind not in ('scan', 'cover') or p_amount <= 0 then
    raise exception 'Invalid credit request';
  end if;
  if auth.role() is distinct from 'service_role' and not public.is_ledger_member(p_ledger_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  if p_ref_id is not null and exists (
    select 1 from public.credit_events
    where ref_id = p_ref_id and event_type = 'debit'
      and ledger_id = p_ledger_id and credit_kind = p_kind
  ) then
    return true;
  end if;

  if p_kind = 'scan' then
    select scan_credits into v_bal from public.ledgers where id = p_ledger_id for update;
    if v_bal is null or v_bal < p_amount then return false; end if;
    update public.ledgers set scan_credits = scan_credits - p_amount where id = p_ledger_id;
  else
    select cover_credits into v_bal from public.ledgers where id = p_ledger_id for update;
    if v_bal is null or v_bal < p_amount then return false; end if;
    update public.ledgers set cover_credits = cover_credits - p_amount where id = p_ledger_id;
  end if;

  insert into public.credit_events (ledger_id, credit_kind, event_type, delta, ref_id)
  values (p_ledger_id, p_kind, 'debit', -p_amount, p_ref_id);

  return true;
end;
$$;
revoke all on function public.consume_ledger_credit(uuid, text, uuid, integer) from public;
grant execute on function public.consume_ledger_credit(uuid, text, uuid, integer) to authenticated, service_role;

create or replace function public.refund_ledger_credit(
  p_ledger_id uuid,
  p_kind text,
  p_ref_id uuid,
  p_note text default 'Job failed'
)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_debited integer;
begin
  if p_ref_id is null or p_kind not in ('scan', 'cover') then return false; end if;
  if auth.role() is distinct from 'service_role' then
    if not public.is_ledger_member(p_ledger_id) then
      raise exception 'Forbidden' using errcode = '42501';
    end if;
    -- Clients may only refund a scan whose research job actually failed.
    if p_kind <> 'scan' or not exists (
      select 1 from public.research_jobs
      where id = p_ref_id and ledger_id = p_ledger_id and status = 'failed'
    ) then
      return false;
    end if;
  end if;

  perform 1 from public.ledgers where id = p_ledger_id for update;

  select abs(delta) into v_debited
  from public.credit_events
  where ledger_id = p_ledger_id and credit_kind = p_kind
    and ref_id = p_ref_id and event_type = 'debit';

  if v_debited is null then return false; end if;

  insert into public.credit_events (ledger_id, credit_kind, event_type, delta, ref_id, note)
  values (p_ledger_id, p_kind, 'refund', v_debited, p_ref_id, left(coalesce(p_note, ''), 250))
  on conflict (ref_id, event_type) where ref_id is not null do nothing;

  if not found then return false; end if;

  if p_kind = 'scan' then
    update public.ledgers set scan_credits = scan_credits + v_debited where id = p_ledger_id;
  else
    update public.ledgers set cover_credits = cover_credits + v_debited where id = p_ledger_id;
  end if;

  return true;
end;
$$;
revoke all on function public.refund_ledger_credit(uuid, text, uuid, text) from public;
grant execute on function public.refund_ledger_credit(uuid, text, uuid, text) to authenticated, service_role;

create or replace function public.claim_research_job(p_job_id uuid, p_engine text default 'gemini')
returns setof public.research_jobs language plpgsql security definer set search_path = public as $$
declare
  v_job public.research_jobs;
begin
  select * into v_job
  from public.research_jobs
  where id = p_job_id
    and status = 'queued'
    and (auth.role() = 'service_role' or public.is_ledger_member(ledger_id))
  for update skip locked;

  if not found then return; end if;

  update public.research_jobs
  set status = 'running',
      engine = case when p_engine in ('gemini', 'deepseek') then p_engine else 'gemini' end,
      claimed_at = now()
  where id = v_job.id
  returning * into v_job;

  return next v_job;
end;
$$;
revoke all on function public.claim_research_job(uuid, text) from public;
grant execute on function public.claim_research_job(uuid, text) to authenticated, service_role;

create or replace function public.finish_research_job(
  p_job_id uuid, p_ok boolean, p_result jsonb, p_error text, p_engine text default null
)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.research_jobs
  set status = case when p_ok then 'done' else 'failed' end,
      engine = coalesce(case when p_engine in ('gemini', 'deepseek') then p_engine end, engine),
      result = case when p_ok then p_result else null end,
      error = case when p_ok then null else left(coalesce(p_error, 'Research failed'), 1000) end,
      finished_at = now()
  where id = p_job_id
    and status = 'running'
    and (auth.role() = 'service_role' or public.is_ledger_member(ledger_id));
end;
$$;
revoke all on function public.finish_research_job(uuid, boolean, jsonb, text, text) from public;
grant execute on function public.finish_research_job(uuid, boolean, jsonb, text, text) to authenticated, service_role;

create or replace function public.purge_stale_sourcing_jobs()
returns void language sql security definer set search_path = public as $$
  delete from public.research_jobs
  where kind = 'sourcing' and created_at < now() - interval '1 day';
$$;
revoke all on function public.purge_stale_sourcing_jobs() from public;
grant execute on function public.purge_stale_sourcing_jobs() to service_role;

create or replace function public.save_listing_drafts(
  p_item_id uuid, p_ledger_id uuid, p_expected jsonb, p_drafts jsonb
)
returns boolean language plpgsql security invoker set search_path = pg_catalog as $$
begin
  update public.items
  set listing_drafts = p_drafts,
      updated_by = nullif(public.current_user_email(), '')
  where id = p_item_id and ledger_id = p_ledger_id and deleted_at is null
    and auth.uid() is not null
    and jsonb_typeof(p_drafts) = 'object'
    and listing_drafts = p_expected;
  return found;
end;
$$;
revoke all on function public.save_listing_drafts(uuid, uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_listing_drafts(uuid, uuid, jsonb, jsonb) to authenticated;

create or replace function public.undo_listing_rewrite(
  p_item_id uuid, p_ledger_id uuid, p_token uuid, p_platform text, p_seen_before jsonb
)
returns boolean language plpgsql security invoker set search_path = pg_catalog as $$
begin
  update public.items
  set listing_drafts = jsonb_set(listing_drafts, array[p_platform], p_seen_before, false),
      updated_by = nullif(public.current_user_email(), '')
  where id = p_item_id and ledger_id = p_ledger_id and deleted_at is null
    and auth.uid() is not null
    and p_platform in ('marketplace', 'ebay', 'etsy')
    and listing_rewrite ->> 'token' = p_token::text
    and jsonb_typeof(p_seen_before) = 'object'
    and listing_rewrite #> array['before', p_platform] = p_seen_before
    and listing_drafts -> p_platform is distinct from p_seen_before;
  return found;
end;
$$;
revoke all on function public.undo_listing_rewrite(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.undo_listing_rewrite(uuid, uuid, uuid, text, jsonb) to authenticated;

create or replace function public.hamming64(a text, b text)
returns integer language sql immutable strict parallel safe as $$
  select bit_count(('x' || a)::bit(64) # ('x' || b)::bit(64))::integer;
$$;

create or replace function public.find_similar_photos(
  p_hashes text[],
  p_max_distance integer default 10,
  p_exclude_item_id uuid default null
)
returns table (
  probe_hash text, photo_id uuid, item_id uuid, item_number text,
  title text, status text, thumb_path text, distance integer
) language sql stable security invoker set search_path = public, extensions as $$
  select
    h.probe_hash, p.id as photo_id, i.id as item_id,
    i.item_number, i.title, i.status,
    cover.storage_path as thumb_path,
    public.hamming64(h.probe_hash, p.dhash) as distance
  from (
    select distinct x as probe_hash
    from unnest(coalesce(p_hashes, '{}'::text[])) as x
    where x ~ '^[0-9a-f]{16}$'
  ) h
  join public.item_photos p
    on p.dhash is not null and p.deleted_at is null
    and public.hamming64(h.probe_hash, p.dhash) <= greatest(0, least(coalesce(p_max_distance, 10), 64))
  join public.items i
    on i.id = p.item_id and i.ledger_id = p.ledger_id
    and i.deleted_at is null and i.is_draft = false
    and (p_exclude_item_id is null or i.id <> p_exclude_item_id)
  left join lateral (
    select c.storage_path from public.item_photos c
    where c.item_id = i.id and c.ledger_id = i.ledger_id and c.deleted_at is null
    order by c.is_cover desc, c.sort_order asc, c.created_at asc
    limit 1
  ) cover on true
  order by h.probe_hash, public.hamming64(h.probe_hash, p.dhash), i.item_number;
$$;

create or replace function public.find_similar_items(
  p_title text, p_maker text default null, p_category text default null,
  p_exclude_item_id uuid default null, p_limit integer default 3, p_min_score real default 0.45
)
returns table (
  item_id uuid, item_number text, title text, status text, thumb_path text, score real
) language sql stable security invoker set search_path = public, extensions as $$
  with probe as (
    select
      lower(btrim(coalesce(p_title, ''))) as t,
      lower(btrim(concat_ws(' ', nullif(btrim(p_title), ''), nullif(btrim(p_maker), ''), nullif(btrim(p_category), '')))) as full_text
  ),
  scored as (
    select
      i.id, i.ledger_id, i.item_number, i.title, i.status,
      greatest(
        similarity(probe.t, lower(i.title)),
        similarity(probe.full_text, lower(btrim(concat_ws(' ', i.title, i.assigned_aesthetic))))
      ) as score
    from public.items i, probe
    where probe.full_text <> ''
      and i.deleted_at is null and i.is_draft = false
      and (p_exclude_item_id is null or i.id <> p_exclude_item_id)
  )
  select
    s.id as item_id, s.item_number, s.title, s.status,
    cover.storage_path as thumb_path, s.score::real as score
  from scored s
  left join lateral (
    select c.storage_path from public.item_photos c
    where c.item_id = s.id and c.ledger_id = s.ledger_id and c.deleted_at is null
    order by c.is_cover desc, c.sort_order asc, c.created_at asc
    limit 1
  ) cover on true
  where s.score >= coalesce(p_min_score, 0.45)
  order by s.score desc, s.item_number
  limit greatest(1, least(coalesce(p_limit, 3), 10));
$$;

revoke all on function public.find_similar_photos(text[], integer, uuid) from public;
revoke all on function public.find_similar_items(text, text, text, uuid, integer, real) from public;
grant execute on function public.hamming64(text, text) to authenticated, service_role;
grant execute on function public.find_similar_photos(text[], integer, uuid) to authenticated, service_role;
grant execute on function public.find_similar_items(text, text, text, uuid, integer, real) to authenticated, service_role;

create or replace function public.claim_next_photo_job()
returns setof public.photo_jobs language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('public.claim_next_photo_job'));
  update public.photo_jobs
  set status = 'failed', finished_at = now(),
      error = coalesce(error, 'Timed out while enhancing photos')
  where status = 'running' and claimed_at < now() - interval '10 minutes' and attempts >= 2;

  return query
  with candidate as (
    select id from public.photo_jobs
    where status = 'queued' or (status = 'running' and claimed_at < now() - interval '10 minutes')
    order by (status = 'running') desc, created_at, id
    limit 1 for update skip locked
  )
  update public.photo_jobs j
  set status = 'running', claimed_at = now(), attempts = j.attempts + 1
  from candidate c where j.id = c.id
  returning j.*;
end;
$$;
revoke all on function public.claim_next_photo_job() from public, anon, authenticated;
grant execute on function public.claim_next_photo_job() to service_role;

create or replace function public.insert_post_ready_photo(
  p_job_id uuid, p_claimed_at timestamptz, p_source_id uuid, p_path text, p_meta jsonb
)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  j public.photo_jobs;
  source public.item_photos;
begin
  select * into j from public.photo_jobs where id = p_job_id;
  if not found then raise exception 'Photo job not found'; end if;
  if split_part(p_path, '/', 1) <> j.ledger_id::text then
    raise exception 'Storage path must start with ledger_id';
  end if;
  perform 1 from public.items where id = j.item_id and ledger_id = j.ledger_id and deleted_at is null for update;
  if not found then raise exception 'Item not found'; end if;
  perform 1 from public.photo_jobs where id = p_job_id and status = 'running' and claimed_at = p_claimed_at for update;
  if not found then raise exception 'Photo job lease lost'; end if;
  select * into source from public.item_photos
  where id = p_source_id and item_id = j.item_id and ledger_id = j.ledger_id
    and kind = 'original' and deleted_at is null for update;
  if not found then raise exception 'Original photo not found'; end if;

  if exists (
    select 1 from public.item_photos
    where item_id = j.item_id and ledger_id = j.ledger_id
      and source_photo_id = source.id and kind = 'enhanced'
      and background is null and deleted_at is null
      and enhance_meta ->> 'engine' = p_meta ->> 'engine'
  ) then
    return false;
  end if;

  with ranked as (
    select id, (row_number() over (order by sort_order, created_at, id) - 1)::integer as position
    from public.item_photos where item_id = j.item_id and ledger_id = j.ledger_id and deleted_at is null
  ), target as (select position from ranked where id = source.id)
  update public.item_photos p
  set sort_order = r.position + (r.position > t.position)::integer,
      is_cover = case when source.is_cover then false else p.is_cover end
  from ranked r, target t where p.id = r.id
    and (p.sort_order <> r.position + (r.position > t.position)::integer
      or (source.is_cover and p.is_cover));

  insert into public.item_photos (
    item_id, ledger_id, storage_path, sort_order, is_cover, kind, background, source_photo_id, enhance_meta
  ) values (
    j.item_id, j.ledger_id, p_path,
    (select sort_order + 1 from public.item_photos where id = source.id),
    source.is_cover, 'enhanced', null, source.id, p_meta
  );
  return true;
end;
$$;
revoke all on function public.insert_post_ready_photo(uuid, timestamptz, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.insert_post_ready_photo(uuid, timestamptz, uuid, text, jsonb) to service_role;

create or replace function public.undo_post_ready_photos(p_item_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  item_ledger uuid;
  restore_cover uuid;
begin
  select ledger_id into item_ledger from public.items where id = p_item_id and deleted_at is null for update;
  if not found or not coalesce(public.is_ledger_member(item_ledger), false) then
    raise exception 'Item not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.photo_jobs where item_id = p_item_id and status in ('queued', 'running')) then
    raise exception 'Photo job is active' using errcode = '55P03';
  end if;

  select source.id into restore_cover from public.item_photos child
  join public.item_photos source on source.id = child.source_photo_id
    and source.item_id = child.item_id and source.ledger_id = child.ledger_id
    and source.kind = 'original' and source.deleted_at is null
  where child.item_id = p_item_id and child.ledger_id = item_ledger and child.deleted_at is null
    and child.kind = 'enhanced' and child.background is null and child.is_cover
  order by child.sort_order, child.created_at, child.id limit 1;

  update public.item_photos set deleted_at = now(), is_cover = false
  where item_id = p_item_id and ledger_id = item_ledger and deleted_at is null
    and kind = 'enhanced' and background is null;
  if not found then return; end if;

  if restore_cover is null and not exists (
    select 1 from public.item_photos
    where item_id = p_item_id and ledger_id = item_ledger and deleted_at is null and is_cover
  ) then
    select id into restore_cover from public.item_photos
    where item_id = p_item_id and ledger_id = item_ledger and deleted_at is null
    order by sort_order, created_at, id limit 1;
  end if;

  with ranked as (
    select id, (row_number() over (order by sort_order, created_at, id) - 1)::integer as position
    from public.item_photos where item_id = p_item_id and ledger_id = item_ledger and deleted_at is null
  )
  update public.item_photos p
  set sort_order = r.position,
      is_cover = case when restore_cover is null then p.is_cover else p.id = restore_cover end
  from ranked r where p.id = r.id
    and (p.sort_order <> r.position or (restore_cover is not null and p.is_cover <> (p.id = restore_cover)));
end;
$$;
revoke all on function public.undo_post_ready_photos(uuid) from public, anon, authenticated;
grant execute on function public.undo_post_ready_photos(uuid) to authenticated;

-- ============================================================================
-- 7. ROW-LEVEL SECURITY & STRICT STORAGE TENANT ISOLATION
-- ============================================================================

alter table public.ledgers enable row level security;
alter table public.ledger_members enable row level security;
alter table public.items enable row level security;
alter table public.item_photos enable row level security;
alter table public.comps enable row level security;
alter table public.staged_photos enable row level security;
alter table public.research_jobs enable row level security;
alter table public.photo_jobs enable row level security;
alter table public.credit_events enable row level security;

revoke all on public.ledgers from public, anon, authenticated;
grant select, update (name, sku_prefix, currency, ebay_marketplace, location_label)
  on public.ledgers to authenticated;
grant all on public.ledgers to service_role;

create policy ledgers_select_member on public.ledgers for select to authenticated
  using (public.is_ledger_member(id));
create policy ledgers_update_owner on public.ledgers for update to authenticated
  using (public.is_ledger_owner(id))
  with check (public.is_ledger_owner(id));

create policy ledger_members_select_member on public.ledger_members for select to authenticated
  using (public.is_ledger_member(ledger_id));

create policy items_select_member on public.items for select to authenticated
  using (public.is_ledger_member(ledger_id));
create policy items_insert_member on public.items for insert to authenticated
  with check (public.is_ledger_member(ledger_id));
create policy items_update_member on public.items for update to authenticated
  using (public.is_ledger_member(ledger_id))
  with check (public.is_ledger_member(ledger_id));
create policy items_delete_member on public.items for delete to authenticated
  using (public.is_ledger_member(ledger_id));

create policy item_photos_select_member on public.item_photos for select to authenticated
  using (public.is_ledger_member(ledger_id));
create policy item_photos_insert_member on public.item_photos for insert to authenticated
  with check (public.is_ledger_member(ledger_id)
    and exists (select 1 from public.items i where i.id = item_photos.item_id and i.ledger_id = item_photos.ledger_id));
create policy item_photos_update_member on public.item_photos for update to authenticated
  using (public.is_ledger_member(ledger_id))
  with check (public.is_ledger_member(ledger_id)
    and exists (select 1 from public.items i where i.id = item_photos.item_id and i.ledger_id = item_photos.ledger_id));
create policy item_photos_delete_member on public.item_photos for delete to authenticated
  using (public.is_ledger_member(ledger_id));

create policy comps_select_member on public.comps for select to authenticated
  using (public.is_ledger_member(ledger_id));
create policy comps_insert_member on public.comps for insert to authenticated
  with check (public.is_ledger_member(ledger_id)
    and exists (select 1 from public.items i where i.id = comps.item_id and i.ledger_id = comps.ledger_id));
create policy comps_update_member on public.comps for update to authenticated
  using (public.is_ledger_member(ledger_id))
  with check (public.is_ledger_member(ledger_id)
    and exists (select 1 from public.items i where i.id = comps.item_id and i.ledger_id = comps.ledger_id));
create policy comps_delete_member on public.comps for delete to authenticated
  using (public.is_ledger_member(ledger_id));

create policy staged_photos_select_member on public.staged_photos for select to authenticated
  using (public.is_ledger_member(ledger_id));
create policy staged_photos_insert_member on public.staged_photos for insert to authenticated
  with check (public.is_ledger_member(ledger_id));
create policy staged_photos_update_member on public.staged_photos for update to authenticated
  using (public.is_ledger_member(ledger_id))
  with check (public.is_ledger_member(ledger_id));
create policy staged_photos_delete_member on public.staged_photos for delete to authenticated
  using (public.is_ledger_member(ledger_id));

create policy research_jobs_select_member on public.research_jobs for select to authenticated
  using (public.is_ledger_member(ledger_id));
create policy research_jobs_insert_member on public.research_jobs for insert to authenticated
  with check (public.is_ledger_member(ledger_id));

revoke all on public.photo_jobs from public, anon, authenticated;
grant select, insert (ledger_id, item_id, payload) on public.photo_jobs to authenticated;
grant all on public.photo_jobs to service_role;

create policy photo_jobs_select_member on public.photo_jobs for select to authenticated
  using (public.is_ledger_member(ledger_id));
create policy photo_jobs_insert_member on public.photo_jobs for insert to authenticated
  with check (
    public.is_ledger_member(ledger_id)
    and exists (
      select 1 from public.items i
      where i.id = photo_jobs.item_id
        and i.ledger_id = photo_jobs.ledger_id
        and i.deleted_at is null
    )
  );

revoke all on public.credit_events from public, anon, authenticated;
grant select on public.credit_events to authenticated;
grant all on public.credit_events to service_role;

create policy credit_events_select_member on public.credit_events for select to authenticated
  using (public.is_ledger_member(ledger_id));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'item-photos', 'item-photos', false, 52428800,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 52428800,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

create policy item_photos_storage_select on storage.objects for select to authenticated
  using (
    bucket_id = 'item-photos'
    and array_length(storage.foldername(name), 1) >= 1
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_ledger_member(((storage.foldername(name))[1])::uuid)
  );

create policy item_photos_storage_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'item-photos'
    and array_length(storage.foldername(name), 1) >= 1
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_ledger_member(((storage.foldername(name))[1])::uuid)
  );

create policy item_photos_storage_update on storage.objects for update to authenticated
  using (
    bucket_id = 'item-photos'
    and array_length(storage.foldername(name), 1) >= 1
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_ledger_member(((storage.foldername(name))[1])::uuid)
  )
  with check (
    bucket_id = 'item-photos'
    and array_length(storage.foldername(name), 1) >= 1
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_ledger_member(((storage.foldername(name))[1])::uuid)
  );

create policy item_photos_storage_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'item-photos'
    and array_length(storage.foldername(name), 1) >= 1
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_ledger_member(((storage.foldername(name))[1])::uuid)
  );
