-- =============================================================================
-- Guapo for friends: anyone may sign up and use the AI, within limits that
-- keep the project on the free tiers (docs/ARCHITECTURE.md, "Security model").
--
--   * ai_usage counts each person's model calls per UTC day and feature.
--     reserve_ai_call and release_ai_call are its only writers, and only the
--     service role (the Edge Functions) may run them; the limits come from the
--     functions' AI_DAILY_LIMIT_* secrets. A person may read their own counts.
--   * A closet holds at most 500 pieces, and one person's photos at most
--     250 MB, so no single account can fill the free project's 1 GB of storage.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- ai_usage
-- -----------------------------------------------------------------------------

create table public.ai_usage (
  owner_id  uuid not null references auth.users (id) on delete cascade,
  day       date not null,   -- a UTC day: one reset for everyone
  feature   text not null check (feature in ('tag_item', 'style', 'fit_check')),
  used      integer not null default 0 check (used >= 0),
  primary key (owner_id, day, feature)
);

comment on table public.ai_usage is 'Model calls per person, UTC day and feature. Written only by reserve_ai_call / release_ai_call.';

-- Everyone's total for a day is summed on every reservation.
create index ai_usage_day_idx on public.ai_usage (day);

alter table public.ai_usage enable row level security;

create policy "ai_usage_select_own" on public.ai_usage
  for select to authenticated using ((select auth.uid()) = owner_id);

-- Only the counting functions write, and they run as the service role, which
-- bypasses RLS but still needs privileges (new tables get none on hosted Supabase).
revoke all on table public.ai_usage from anon, authenticated, service_role;
grant select                 on table public.ai_usage to authenticated;
grant select, insert, update on table public.ai_usage to service_role;

-- -----------------------------------------------------------------------------
-- RPC: count one model call, or say which allowance is used up
-- -----------------------------------------------------------------------------

create function public.reserve_ai_call(
  p_owner           uuid,
  p_feature         text,
  p_person_limit    integer,
  p_everyone_limit  integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_day    date := (now() at time zone 'utc')::date;
  v_used   integer;
  v_total  integer;
begin
  if p_owner is null
     or p_feature is null
     or p_feature not in ('tag_item', 'style', 'fit_check')
     or p_person_limit is null or p_person_limit < 0
     or p_everyone_limit is null or p_everyone_limit < 0 then
    raise exception 'reserve_ai_call needs an owner, a known feature and two limits of 0 or more'
      using errcode = '22023';
  end if;

  -- One reservation at a time, so two calls at once can't both take the last
  -- one. It's held until this call's transaction ends: microseconds.
  perform pg_advisory_xact_lock(hashtextextended('guapo.ai_usage', 0));

  select coalesce(max(u.used), 0)
    into v_used
    from public.ai_usage u
   where u.owner_id = p_owner and u.day = v_day and u.feature = p_feature;

  if v_used >= p_person_limit then
    return jsonb_build_object('ok', false, 'scope', 'person', 'limit', p_person_limit);
  end if;

  select coalesce(sum(u.used), 0)
    into v_total
    from public.ai_usage u
   where u.day = v_day;

  if v_total >= p_everyone_limit then
    return jsonb_build_object('ok', false, 'scope', 'everyone', 'limit', p_everyone_limit);
  end if;

  insert into public.ai_usage as u (owner_id, day, feature, used)
  values (p_owner, v_day, p_feature, 1)
  on conflict (owner_id, day, feature) do update
    set used = u.used + 1;

  return jsonb_build_object('ok', true, 'day', v_day);
end;
$$;

comment on function public.reserve_ai_call is 'Counts one model call for a person today, unless their allowance for the feature, or everyone''s for the day, is used up. Answers {ok, day} or {ok: false, scope, limit}.';

-- -----------------------------------------------------------------------------
-- RPC: uncount a call the model service failed to answer
-- -----------------------------------------------------------------------------

create function public.release_ai_call(
  p_owner    uuid,
  p_feature  text,
  p_day      date
)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.ai_usage u
     set used = u.used - 1
   where u.owner_id = p_owner
     and u.day = p_day
     and u.feature = p_feature
     and u.used > 0;
$$;

comment on function public.release_ai_call is 'Hands back a call reserved on p_day. Never takes a count below zero.';

-- Supabase's default privileges let anon and authenticated execute new
-- functions; only the Edge Functions' service role may count calls.
revoke execute on function public.reserve_ai_call(uuid, text, integer, integer)
  from public, anon, authenticated;
revoke execute on function public.release_ai_call(uuid, text, date)
  from public, anon, authenticated;
grant execute on function public.reserve_ai_call(uuid, text, integer, integer) to service_role;
grant execute on function public.release_ai_call(uuid, text, date) to service_role;

-- -----------------------------------------------------------------------------
-- At most 500 pieces per closet
-- -----------------------------------------------------------------------------

create function public.enforce_closet_size()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Two inserts at once for the same person can't both take the last place.
  perform pg_advisory_xact_lock(hashtextextended('guapo.items.' || new.owner_id::text, 0));

  if (select count(*) from public.items i where i.owner_id = new.owner_id) >= 500 then
    raise exception 'a closet holds at most 500 pieces'
      using errcode = '54000';  -- program_limit_exceeded: the apps name it
  end if;

  return new;
end;
$$;

create trigger items_enforce_closet_size
  before insert on public.items
  for each row execute function public.enforce_closet_size();

-- Trigger functions: Postgres doesn't check EXECUTE when a trigger fires.
revoke execute on function public.enforce_closet_size() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- At most 250 MB of photos per person
-- -----------------------------------------------------------------------------

-- The caller's photos, in bytes. SECURITY INVOKER: storage.objects' own RLS
-- shows the caller only their folder, and the WHERE says the same.
create function public.closet_bytes_used()
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint
    from storage.objects o
   where o.bucket_id = 'closet'
     and (storage.foldername(o.name))[1] = (select auth.uid())::text;
$$;

comment on function public.closet_bytes_used is 'Bytes the caller already stores in the closet bucket; the upload policy keeps it under 250 MB.';

revoke execute on function public.closet_bytes_used() from public, anon;
grant execute on function public.closet_bytes_used() to authenticated;

-- Same as init's policy, plus the size check. An upload is allowed while the
-- folder holds less than 250 MB, so it can end at most one file (≤ 10 MB,
-- the bucket's limit) over.
drop policy "closet_insert_own" on storage.objects;

create policy "closet_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'closet'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.closet_bytes_used()) < 250 * 1024 * 1024
  );
