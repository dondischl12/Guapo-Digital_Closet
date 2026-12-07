-- =============================================================================
-- Guapo — initial schema (v0, with the v1/v2 tables the brief already defines)
--
-- Deviations from the brief's data model, all deliberate:
--   * owner_id on every table. Guapo is single-user, but "RLS on every table"
--     only means something if rows are owned. A stray sign-up sees nothing.
--   * items.name / items.fabric. tag-item returns both and the UI shows them
--     ("Oatmeal crewneck", "Wool blend"); the brief's table had no columns.
--   * items.single_shoe. The flat lay draws a single-shoe photo as an offset
--     pair; a photo of both shoes is drawn once.
--   * items.ai_tags. The tagger's untouched suggestion, so v2 can learn from
--     what you corrected (stated vs revealed preference).
--   * fit_profile is keyed by owner_id instead of a constant id = 1.
--   * outfits.name / outfits.source so v1's generated looks ("The quiet layer")
--     and v0's hand-built ones live in the same table.
--   * Storage paths are always "<owner_id>/...", enforced by CHECKs + policies.
--
-- Enumerations are CHECK constraints rather than Postgres enums: they are
-- cheaper to evolve, and supabase/functions/_shared/taxonomy_test.ts fails the
-- build if they drift from taxonomy.json.
--
-- Table privileges are granted explicitly (see the end of the RLS section):
-- Supabase projects no longer expose new public tables to the Data API on
-- their own (https://supabase.com/changelog/45329).
-- =============================================================================

create extension if not exists vector with schema extensions;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- True when every path's first segment is the owner's id, i.e. each file lives
-- in the owner's storage folder (the array form of items' path CHECK). A NULL
-- element fails. A function because CHECK constraints can't hold subqueries;
-- IMMUTABLE because Postgres assumes a CHECK's result never changes.
create or replace function public.paths_in_owner_folder(paths text[], owner_id uuid)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select not exists (
    select 1
      from unnest(paths) as p (path)
     where p.path is null
        or split_part(p.path, '/', 1) <> owner_id::text
  );
$$;

-- Rejects item_ids that are duplicated, missing, or owned by someone else.
-- SECURITY INVOKER on purpose: it runs under the caller's RLS, so another
-- user's items are invisible here and count as missing.
create or replace function public.assert_items_owned()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  missing_count integer;
begin
  if new.item_ids is null then
    return new;
  end if;

  if cardinality(new.item_ids) <> (select count(distinct id) from unnest(new.item_ids) as t (id)) then
    raise exception 'item_ids must not contain duplicates'
      using errcode = '23514';
  end if;

  select count(*)
    into missing_count
    from unnest(new.item_ids) as t (id)
   where not exists (
     select 1
       from public.items i
      where i.id = t.id
        and i.owner_id = new.owner_id
   );

  if missing_count > 0 then
    raise exception 'item_ids references % item(s) that do not exist or are not yours', missing_count
      using errcode = '23503';
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- items
-- -----------------------------------------------------------------------------

create table public.items (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  image_path   text not null,                 -- original photo
  cutout_path  text not null,                 -- background-removed PNG

  name         text not null check (char_length(name) between 1 and 60),
  category     text not null check (category in ('top', 'bottom', 'outerwear', 'shoes', 'accessory', 'full_body')),
  subcategory  text check (char_length(subcategory) <= 40),
  colors       text[] not null check (                 -- 1–3, dominant first
                 cardinality(colors) between 1 and 3
                 and colors <@ array[
                   'black', 'charcoal', 'grey', 'light_grey', 'white', 'cream', 'oatmeal', 'beige',
                   'tan', 'camel', 'brown', 'chocolate', 'khaki', 'olive', 'sage', 'forest_green',
                   'green', 'navy', 'indigo', 'blue', 'light_blue', 'burgundy', 'red', 'rust',
                   'orange', 'mustard', 'yellow', 'pink', 'purple', 'lavender'
                 ]::text[]
               ),
  pattern      text check (pattern in ('solid', 'stripe', 'plaid', 'graphic', 'floral', 'print', 'camo', 'colorblock', 'textured')),
  formality    smallint check (formality between 1 and 5),
  seasons      text[] not null default '{}' check (seasons <@ array['spring', 'summer', 'fall', 'winter']::text[]),
  warmth       smallint check (warmth between 1 and 5),
  fit          text check (fit in ('slim', 'regular', 'relaxed', 'oversized', 'cropped')),
  vibe         text[] not null default '{}' check (
                 cardinality(vibe) <= 3
                 and vibe <@ array[
                   'minimal', 'classic', 'prep', 'old_money', 'tailored', 'smart_casual', 'streetwear',
                   'workwear', 'athleisure', 'outdoor', 'vintage', 'edgy', 'grunge', 'bohemian', 'y2k'
                 ]::text[]
               ),
  fabric       text check (char_length(fabric) <= 40),
  brand        text check (char_length(brand) <= 40),
  fit_notes    text check (char_length(fit_notes) <= 1000),   -- user-written: 'crops short on me'
  status       text not null default 'available' check (status in ('available', 'laundry', 'stored')),
  single_shoe  boolean not null default false,
  ai_tags      jsonb,
  embedding    extensions.vector(512),          -- FashionCLIP, filled by the Modal service (v1)

  constraint items_paths_in_owner_folder check (
    split_part(image_path, '/', 1) = owner_id::text
    and split_part(cutout_path, '/', 1) = owner_id::text
  )
);

comment on table public.items is 'Every garment you own, one row per photographed piece.';
comment on column public.items.ai_tags is 'tag-item''s original suggestion, kept to learn from corrections.';
comment on column public.items.single_shoe is 'Shoes only: the photo shows one shoe, so the flat lay draws an offset pair.';

create index items_owner_created_idx on public.items (owner_id, created_at desc);

create trigger items_set_updated_at
  before update on public.items
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- fit_profile (one row per user)
-- -----------------------------------------------------------------------------

create table public.fit_profile (
  owner_id          uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  updated_at        timestamptz not null default now(),
  height_cm         smallint check (height_cm between 100 and 250),
  notes             text[] not null default '{}' check (cardinality(notes) <= 40),  -- 'long torso', 'prefer relaxed tops'
  base_photo_paths  text[] not null default '{}' check (cardinality(base_photo_paths) <= 2),  -- v2 try-on

  constraint fit_profile_photos_in_owner_folder check (
    public.paths_in_owner_folder(base_photo_paths, owner_id)
  )
);

create trigger fit_profile_set_updated_at
  before update on public.fit_profile
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- outfits
-- -----------------------------------------------------------------------------

create table public.outfits (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz not null default now(),
  item_ids      uuid[] not null check (cardinality(item_ids) between 1 and 8),
  source        text not null default 'manual' check (source in ('manual', 'generated')),
  occasion      text check (char_length(occasion) <= 60),
  weather       jsonb,
  name          text check (char_length(name) <= 60),      -- v1: 'The quiet layer'
  reason        text check (char_length(reason) <= 400),
  rating        smallint check (rating between -1 and 1),
  collage_path  text,

  constraint outfits_collage_in_owner_folder check (
    collage_path is null or split_part(collage_path, '/', 1) = owner_id::text
  )
);

create index outfits_owner_created_idx on public.outfits (owner_id, created_at desc);

create trigger outfits_assert_items_owned
  before insert or update of item_ids on public.outfits
  for each row execute function public.assert_items_owned();

-- -----------------------------------------------------------------------------
-- wear_log
-- -----------------------------------------------------------------------------

create table public.wear_log (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  worn_on     date not null,   -- the wearer's local calendar day, sent by the app (never UTC current_date)
  outfit_id   uuid references public.outfits (id) on delete set null,
  item_ids    uuid[] not null check (cardinality(item_ids) between 1 and 8)
);

-- Logging the same look twice on the same day is a no-op (see log_wear).
create unique index wear_log_owner_day_items_key on public.wear_log (owner_id, worn_on, item_ids);
create index wear_log_owner_worn_idx on public.wear_log (owner_id, worn_on desc);
create index wear_log_item_ids_idx on public.wear_log using gin (item_ids);

create trigger wear_log_assert_items_owned
  before insert or update of item_ids on public.wear_log
  for each row execute function public.assert_items_owned();

-- -----------------------------------------------------------------------------
-- fit_checks (v1)
-- -----------------------------------------------------------------------------

create table public.fit_checks (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  item_ids    uuid[] check (cardinality(item_ids) <= 8),
  photo_path  text,             -- deleted after analysis by default
  feedback    text,
  verdict     text check (verdict in ('works', 'adjust', 'skip')),

  constraint fit_checks_photo_in_owner_folder check (
    photo_path is null or split_part(photo_path, '/', 1) = owner_id::text
  )
);

create index fit_checks_owner_created_idx on public.fit_checks (owner_id, created_at desc);

create trigger fit_checks_assert_items_owned
  before insert or update of item_ids on public.fit_checks
  for each row execute function public.assert_items_owned();

-- -----------------------------------------------------------------------------
-- Read model: wear count + last worn day per item
-- security_invoker makes the view run under the caller's RLS.
-- -----------------------------------------------------------------------------

create view public.item_wear_stats
with (security_invoker = true)
as
select
  i.id                     as item_id,
  count(w.id)::integer     as wear_count,
  max(w.worn_on)           as last_worn_on
from public.items i
left join public.wear_log w
  on w.owner_id = i.owner_id
 and i.id = any (w.item_ids)
group by i.id;

comment on view public.item_wear_stats is 'Freshness inputs: how often and how recently each item was worn.';

-- -----------------------------------------------------------------------------
-- RPC: log a worn look atomically and idempotently
-- -----------------------------------------------------------------------------

create or replace function public.log_wear(
  p_item_ids  uuid[],
  p_worn_on   date,
  p_occasion  text default null
)
returns public.wear_log
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item_ids   uuid[];
  v_outfit_id  uuid;
  v_row        public.wear_log;
begin
  if p_item_ids is null or cardinality(p_item_ids) = 0 then
    raise exception 'a look needs at least one item' using errcode = '22023';
  end if;

  -- Allow back-filling up to a year; a client clock a day ahead of UTC is fine.
  if p_worn_on is null
     or p_worn_on > current_date + 1
     or p_worn_on < current_date - 366 then
    raise exception 'worn_on % is out of range', p_worn_on using errcode = '22023';
  end if;

  select array_agg(distinct id order by id)
    into v_item_ids
    from unnest(p_item_ids) as t (id);

  -- Fast path: this look is already logged for that day.
  select *
    into v_row
    from public.wear_log w
   where w.owner_id = (select auth.uid())
     and w.worn_on = p_worn_on
     and w.item_ids = v_item_ids;

  if found then
    return v_row;
  end if;

  insert into public.outfits (item_ids, occasion, source)
  values (v_item_ids, p_occasion, 'manual')
  returning id into v_outfit_id;

  -- Two identical calls at once can both miss the check above. The unique
  -- index makes the later insert wait for the earlier transaction, and
  -- DO NOTHING turns its duplicate into "no row" instead of a 23505.
  insert into public.wear_log (worn_on, outfit_id, item_ids)
  values (p_worn_on, v_outfit_id, v_item_ids)
  on conflict (owner_id, worn_on, item_ids) do nothing
  returning * into v_row;

  if found then
    return v_row;
  end if;

  -- Lost that race: drop the outfit made for it and return the winner's row,
  -- which this new statement can see now that the winner has committed.
  delete from public.outfits o where o.id = v_outfit_id;

  select *
    into strict v_row
    from public.wear_log w
   where w.owner_id = (select auth.uid())
     and w.worn_on = p_worn_on
     and w.item_ids = v_item_ids;

  return v_row;
end;
$$;

comment on function public.log_wear is 'Records a worn look (outfit + wear_log) in one transaction. Same look, same day, even from concurrent calls: returns the existing row.';

-- -----------------------------------------------------------------------------
-- Row Level Security — owner-only on every table
-- (select auth.uid()) is wrapped so Postgres evaluates it once per statement.
-- -----------------------------------------------------------------------------

alter table public.items       enable row level security;
alter table public.fit_profile enable row level security;
alter table public.outfits     enable row level security;
alter table public.wear_log    enable row level security;
alter table public.fit_checks  enable row level security;

-- items
create policy "items_select_own" on public.items
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "items_insert_own" on public.items
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "items_update_own" on public.items
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "items_delete_own" on public.items
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- fit_profile
create policy "fit_profile_select_own" on public.fit_profile
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "fit_profile_insert_own" on public.fit_profile
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "fit_profile_update_own" on public.fit_profile
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

-- outfits
create policy "outfits_select_own" on public.outfits
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "outfits_insert_own" on public.outfits
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "outfits_update_own" on public.outfits
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "outfits_delete_own" on public.outfits
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- wear_log (append + undo; history is not edited in place)
create policy "wear_log_select_own" on public.wear_log
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "wear_log_insert_own" on public.wear_log
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "wear_log_delete_own" on public.wear_log
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- fit_checks
create policy "fit_checks_select_own" on public.fit_checks
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "fit_checks_insert_own" on public.fit_checks
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "fit_checks_update_own" on public.fit_checks
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "fit_checks_delete_own" on public.fit_checks
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- -----------------------------------------------------------------------------
-- Privileges for the Data API roles
-- Without a GRANT, PostgREST answers 42501 before RLS is consulted, and new
-- Supabase projects grant nothing on new public tables
-- (https://supabase.com/changelog/45329). So every privilege is explicit and
-- mirrors a policy above: no policy, no grant. Revoking first makes the result
-- exact even on a project that still has the old auto-expose defaults (which
-- also grant TRUNCATE, REFERENCES and TRIGGER). anon gets nothing.
-- supabase/config.jsonc turns auto-exposure off locally to match.
-- -----------------------------------------------------------------------------

revoke all on table
  public.items, public.fit_profile, public.outfits, public.wear_log, public.fit_checks, public.item_wear_stats
  from anon, authenticated;

grant select, insert, update, delete on table public.items           to authenticated;
grant select, insert, update         on table public.fit_profile     to authenticated;
grant select, insert, update, delete on table public.outfits         to authenticated;
grant select, insert, delete         on table public.wear_log        to authenticated;
grant select, insert, update, delete on table public.fit_checks      to authenticated;
grant select                         on table public.item_wear_stats to authenticated;

revoke execute on function public.log_wear(uuid[], date, text) from public, anon;
grant execute on function public.log_wear(uuid[], date, text) to authenticated;
-- Evaluated by fit_profile's CHECK as the writing role, so it needs EXECUTE.
revoke execute on function public.paths_in_owner_folder(text[], uuid) from public, anon;
grant execute on function public.paths_in_owner_folder(text[], uuid) to authenticated;
-- Trigger functions: Postgres doesn't check EXECUTE when a trigger fires.
revoke execute on function public.assert_items_owned() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Storage: one private bucket, objects live under "<owner_id>/..."
--   <owner_id>/items/<item_id>/original.jpg
--   <owner_id>/items/<item_id>/cutout.png
-- -----------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('closet', 'closet', false, 10485760, array['image/jpeg', 'image/png'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "closet_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'closet' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "closet_insert_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'closet' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "closet_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'closet' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'closet' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "closet_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'closet' and (storage.foldername(name))[1] = (select auth.uid())::text);
