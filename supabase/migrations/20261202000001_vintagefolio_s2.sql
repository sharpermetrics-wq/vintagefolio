-- VintageFolio Consumer v1 — Sprint 2 Additive Migration
-- Adds 400px thumbnail paths, photo_jobs job_kind ('enhance' | 'cover'),
-- cover-credit refund guard, and non-destructive AI cover photo RPCs.
--
-- Orchestrator hardening on top of Nash's draft (see 02-REPORT-S2.md):
--   H1 job lifecycle RPCs (claim/finish/refund research + cover, insert_cover_photo)
--      are service_role only, so a signed-in user cannot mark their own in-flight
--      job failed and self-refund while the server still delivers the result.
--   H2 finish_research_job / finish_cover_job return boolean (did the job transition).
--   H3 clients cannot choose job_kind on photo_jobs inserts (always 'enhance').
--   H4 AI cover remembers the previous cover; undo restores it, not just the source.


-- 1. Thumbnail storage paths (tenant-prefixed when present)
alter table public.item_photos
  add column if not exists thumb_path text;


alter table public.item_photos
  drop constraint if exists item_photos_thumb_path_ledger_check;
alter table public.item_photos
  add constraint item_photos_thumb_path_ledger_check
  check (thumb_path is null or split_part(thumb_path, '/', 1) = ledger_id::text);


alter table public.staged_photos
  add column if not exists thumb_path text;


alter table public.staged_photos
  drop constraint if exists staged_photos_thumb_path_ledger_check;
alter table public.staged_photos
  add constraint staged_photos_thumb_path_ledger_check
  check (thumb_path is null or split_part(thumb_path, '/', 1) = ledger_id::text);


-- 2. Split photo_jobs by job_kind so Railway ('enhance') and Vercel ('cover') never collide
alter table public.photo_jobs
  add column if not exists job_kind text not null default 'enhance';


alter table public.photo_jobs
  drop constraint if exists photo_jobs_job_kind_check;
alter table public.photo_jobs
  add constraint photo_jobs_job_kind_check
  check (job_kind in ('enhance', 'cover'));


drop index if exists public.photo_jobs_item_active;
create unique index photo_jobs_item_active
  on public.photo_jobs (item_id, job_kind)
  where status in ('queued', 'running');


revoke insert on public.photo_jobs from authenticated;
-- H3: job_kind is not client-writable; cover jobs are created by the server (service_role).
grant insert (ledger_id, item_id, payload) on public.photo_jobs to authenticated;


-- 3. Railway OpenCV worker claims ONLY job_kind = 'enhance'
create or replace function public.claim_next_photo_job()
returns setof public.photo_jobs language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('public.claim_next_photo_job'));
  update public.photo_jobs
  set status = 'failed', finished_at = now(),
      error = coalesce(error, 'Timed out while enhancing photos')
  where job_kind = 'enhance'
    and status = 'running'
    and claimed_at < now() - interval '10 minutes'
    and attempts >= 2;


  return query
  with candidate as (
    select id from public.photo_jobs
    where job_kind = 'enhance'
      and (status = 'queued' or (status = 'running' and claimed_at < now() - interval '10 minutes'))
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


-- 4. Vercel AI Cover job lifecycle RPCs
create or replace function public.claim_cover_job(p_job_id uuid)
returns setof public.photo_jobs language plpgsql security definer set search_path = public as $$
declare
  v_job public.photo_jobs;
begin
  select * into v_job
  from public.photo_jobs
  where id = p_job_id
    and job_kind = 'cover'
    and status = 'queued'
    and (auth.role() = 'service_role' or public.is_ledger_member(ledger_id))
  for update skip locked;


  if not found then return; end if;


  update public.photo_jobs
  set status = 'running',
      claimed_at = now(),
      attempts = attempts + 1
  where id = v_job.id
  returning * into v_job;


  return next v_job;
end;
$$;
revoke all on function public.claim_cover_job(uuid) from public, anon, authenticated;
grant execute on function public.claim_cover_job(uuid) to service_role;


create or replace function public.finish_cover_job(
  p_job_id uuid,
  p_ok boolean,
  p_result jsonb default null,
  p_error text default null
)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.photo_jobs
  set status = case when p_ok then 'done' else 'failed' end,
      result = case when p_ok then p_result else null end,
      error = case when p_ok then null else left(coalesce(p_error, 'Cover generation failed'), 1000) end,
      finished_at = now()
  where id = p_job_id
    and job_kind = 'cover'
    and status in ('queued', 'running')
    and (auth.role() = 'service_role' or public.is_ledger_member(ledger_id));
  return found;
end;
$$;
revoke all on function public.finish_cover_job(uuid, boolean, jsonb, text) from public, anon, authenticated;
grant execute on function public.finish_cover_job(uuid, boolean, jsonb, text) to service_role;


-- 5. Extend client-side refund guard to cover BOTH scan (research_jobs) and cover (photo_jobs)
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


    if p_kind = 'scan' then
      if not exists (
        select 1 from public.research_jobs
        where id = p_ref_id and ledger_id = p_ledger_id and status = 'failed'
      ) then
        return false;
      end if;
    else
      if not exists (
        select 1 from public.photo_jobs
        where id = p_ref_id and ledger_id = p_ledger_id
          and job_kind = 'cover' and status = 'failed'
      ) then
        return false;
      end if;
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
revoke all on function public.refund_ledger_credit(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.refund_ledger_credit(uuid, text, uuid, text) to service_role;


-- 6. Update insert_post_ready_photo to accept optional p_thumb_path (drop 5-arg signature to avoid overload ambiguity)
drop function if exists public.insert_post_ready_photo(uuid, timestamptz, uuid, text, jsonb);


create or replace function public.insert_post_ready_photo(
  p_job_id uuid,
  p_claimed_at timestamptz,
  p_source_id uuid,
  p_path text,
  p_meta jsonb,
  p_thumb_path text default null
)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  j public.photo_jobs;
  source public.item_photos;
begin
  select * into j from public.photo_jobs where id = p_job_id;
  if not found then raise exception 'Photo job not found'; end if;
  if j.job_kind <> 'enhance' then raise exception 'Wrong photo job kind'; end if;
  if split_part(p_path, '/', 1) <> j.ledger_id::text then
    raise exception 'Storage path must start with ledger_id';
  end if;
  if p_thumb_path is not null and split_part(p_thumb_path, '/', 1) <> j.ledger_id::text then
    raise exception 'Thumb path must start with ledger_id';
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
    item_id, ledger_id, storage_path, thumb_path, sort_order, is_cover, kind, background, source_photo_id, enhance_meta
  ) values (
    j.item_id, j.ledger_id, p_path, p_thumb_path,
    (select sort_order + 1 from public.item_photos where id = source.id),
    source.is_cover, 'enhanced', null, source.id, p_meta
  );
  return true;
end;
$$;
revoke all on function public.insert_post_ready_photo(uuid, timestamptz, uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.insert_post_ready_photo(uuid, timestamptz, uuid, text, jsonb, text) to service_role;


-- 7. Non-destructive AI cover photo insert & 1-tap undo RPCs
create or replace function public.insert_cover_photo(
  p_job_id uuid,
  p_source_id uuid,
  p_path text,
  p_thumb_path text,
  p_background text,
  p_meta jsonb default '{}'::jsonb
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  j public.photo_jobs;
  source public.item_photos;
  v_new_id uuid;
  v_prev_cover uuid;
begin
  if p_background not in ('linen', 'white', 'studio') then
    raise exception 'Invalid cover background preset';
  end if;
  select * into j from public.photo_jobs where id = p_job_id for update;
  if not found or j.job_kind <> 'cover' or j.status <> 'running' then
    raise exception 'Active cover job not found';
  end if;
  if auth.role() is distinct from 'service_role' and not public.is_ledger_member(j.ledger_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if split_part(p_path, '/', 1) <> j.ledger_id::text then
    raise exception 'Storage path must start with ledger_id';
  end if;
  if p_thumb_path is not null and split_part(p_thumb_path, '/', 1) <> j.ledger_id::text then
    raise exception 'Thumb path must start with ledger_id';
  end if;


  perform 1 from public.items where id = j.item_id and ledger_id = j.ledger_id and deleted_at is null for update;
  if not found then raise exception 'Item not found'; end if;


  select * into source from public.item_photos
  where id = p_source_id and item_id = j.item_id and ledger_id = j.ledger_id and deleted_at is null;
  if not found then raise exception 'Source photo not found'; end if;


  -- H4: remember which photo was the cover so undo can put it back.
  select id into v_prev_cover from public.item_photos
  where item_id = j.item_id and ledger_id = j.ledger_id and deleted_at is null and is_cover
  order by sort_order, created_at, id limit 1;

  -- Shift existing photos down by 1 and clear existing cover flag (original stays intact)
  with ranked as (
    select id, row_number() over (order by sort_order, created_at, id)::integer as next_pos
    from public.item_photos
    where item_id = j.item_id and ledger_id = j.ledger_id and deleted_at is null
  )
  update public.item_photos p
  set sort_order = r.next_pos,
      is_cover = false
  from ranked r
  where p.id = r.id;


  insert into public.item_photos (
    item_id, ledger_id, storage_path, thumb_path, sort_order, is_cover, kind, background, source_photo_id, enhance_meta
  ) values (
    j.item_id, j.ledger_id, p_path, p_thumb_path, 0, true, 'enhanced', p_background, source.id,
    coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('previous_cover_id', v_prev_cover)
  )
  returning id into v_new_id;


  return v_new_id;
end;
$$;
revoke all on function public.insert_cover_photo(uuid, uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.insert_cover_photo(uuid, uuid, text, text, text, jsonb) to service_role;


create or replace function public.undo_cover_photo(p_item_id uuid, p_photo_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_ledger uuid;
  v_photo public.item_photos;
  v_restore_id uuid;
begin
  select ledger_id into v_ledger from public.items where id = p_item_id and deleted_at is null for update;
  if not found or not coalesce(public.is_ledger_member(v_ledger), false) then
    raise exception 'Item not found' using errcode = 'P0002';
  end if;


  select * into v_photo from public.item_photos
  where id = p_photo_id and item_id = p_item_id and ledger_id = v_ledger
    and kind = 'enhanced' and background is not null and deleted_at is null
  for update;
  if not found then return; end if;


  update public.item_photos set deleted_at = now(), is_cover = false where id = v_photo.id;


  if v_photo.is_cover then
    -- H4: prefer the photo that was the cover before this AI cover, then its source, then the first photo.
    select id into v_restore_id from public.item_photos
    where id = nullif(v_photo.enhance_meta ->> 'previous_cover_id', '')::uuid
      and item_id = p_item_id and ledger_id = v_ledger and deleted_at is null;

    if v_restore_id is null then
      select id into v_restore_id from public.item_photos
      where id = v_photo.source_photo_id and item_id = p_item_id and ledger_id = v_ledger and deleted_at is null;
    end if;

    if v_restore_id is null then
      select id into v_restore_id from public.item_photos
      where item_id = p_item_id and ledger_id = v_ledger and deleted_at is null
      order by sort_order, created_at, id limit 1;
    end if;
  end if;

  with ranked as (
    select id, (row_number() over (order by sort_order, created_at, id) - 1)::integer as pos
    from public.item_photos where item_id = p_item_id and ledger_id = v_ledger and deleted_at is null
  )
  update public.item_photos p
  set sort_order = r.pos,
      is_cover = case when v_restore_id is null then p.is_cover else p.id = v_restore_id end
  from ranked r where p.id = r.id;
end;
$$;
revoke all on function public.undo_cover_photo(uuid, uuid) from public, anon;
grant execute on function public.undo_cover_photo(uuid, uuid) to authenticated;


-- 8. H1/H2: research job lifecycle is server-only and finish reports whether it transitioned.
drop function if exists public.finish_research_job(uuid, boolean, jsonb, text, text);
create function public.finish_research_job(
  p_job_id uuid, p_ok boolean, p_result jsonb, p_error text, p_engine text default null
)
returns boolean language plpgsql security definer set search_path = public as $$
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
  return found;
end;
$$;
revoke all on function public.finish_research_job(uuid, boolean, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.finish_research_job(uuid, boolean, jsonb, text, text) to service_role;

revoke all on function public.claim_research_job(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_research_job(uuid, text) to service_role;
