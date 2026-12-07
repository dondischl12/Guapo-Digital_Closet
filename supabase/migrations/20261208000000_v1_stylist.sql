-- =============================================================================
-- Guapo v1: the stylist (docs/STYLIST_API.md, "Database")
--
--   * log_wear takes the generated look's details (occasion, name, reason,
--     source, weather) and stores them on the outfit it creates. The
--     three-argument version is dropped, so PostgREST sees one signature and
--     never has to choose between overloads.
--   * fit_checks gains headline, points and occasion. The mirror photo is never
--     stored, so photo_path stays null.
--   * outfits.occasion and fit_checks.occasion take only the `occasions` list
--     in taxonomy.json; supabase/functions/_shared/taxonomy_test.ts reads the
--     two `add constraint ... check (occasion in (...))` statements below and
--     fails the build if they drift from it.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Occasions
-- -----------------------------------------------------------------------------

-- Postgres named init's inline `check (char_length(occasion) <= 60)` after the
-- table and column. v0 never wrote an occasion (the app sent null), so every
-- existing row passes the new check.
alter table public.outfits drop constraint outfits_occasion_check;

alter table public.outfits
  add constraint outfits_occasion_check check (
    occasion in ('everyday', 'class', 'work', 'date', 'interview', 'going_out', 'gym', 'family_dinner')
  );

-- -----------------------------------------------------------------------------
-- fit_checks: what the fit-check function answered, minus the photo
-- -----------------------------------------------------------------------------

alter table public.fit_checks
  add column headline text,
  add column points   jsonb not null default '[]'::jsonb,
  add column occasion text;

alter table public.fit_checks
  add constraint fit_checks_headline_check check (char_length(headline) <= 80),
  -- CASE, not AND: Postgres doesn't promise to evaluate AND left to right, and
  -- jsonb_array_length raises on anything but an array.
  add constraint fit_checks_points_check check (
    case when jsonb_typeof(points) = 'array' then jsonb_array_length(points) <= 5 else false end
  ),
  add constraint fit_checks_occasion_check check (
    occasion in ('everyday', 'class', 'work', 'date', 'interview', 'going_out', 'gym', 'family_dinner')
  );

comment on column public.fit_checks.points is
  'The numbered notes as fit-check returned them: [{x, y, kind, title, detail, fix, ref}], at most 5.';

-- -----------------------------------------------------------------------------
-- RPC: log_wear with the look's details
-- -----------------------------------------------------------------------------

drop function public.log_wear(uuid[], date, text);

create function public.log_wear(
  p_item_ids  uuid[],
  p_worn_on   date,
  p_occasion  text  default null,
  p_name      text  default null,
  p_reason    text  default null,
  p_source    text  default 'manual',
  p_weather   jsonb default null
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

  -- Checked here, before the fast path, so a bad argument fails the same way
  -- whether or not the look is already logged. The limits match the outfits
  -- CHECKs; occasion is left to outfits_occasion_check, so the list lives in
  -- one place per table.
  if p_source is null or p_source not in ('manual', 'generated') then
    raise exception 'source must be manual or generated' using errcode = '22023';
  end if;
  if char_length(p_name) > 60 then
    raise exception 'name is longer than 60 characters' using errcode = '22023';
  end if;
  if char_length(p_reason) > 400 then
    raise exception 'reason is longer than 400 characters' using errcode = '22023';
  end if;
  -- A JSON null from the client counts as no weather.
  if p_weather is not null and jsonb_typeof(p_weather) not in ('object', 'null') then
    raise exception 'weather must be a JSON object or null' using errcode = '22023';
  end if;

  select array_agg(distinct id order by id)
    into v_item_ids
    from unnest(p_item_ids) as t (id);

  -- Fast path: this look is already logged for that day. Its outfit keeps the
  -- details it was first logged with.
  select *
    into v_row
    from public.wear_log w
   where w.owner_id = (select auth.uid())
     and w.worn_on = p_worn_on
     and w.item_ids = v_item_ids;

  if found then
    return v_row;
  end if;

  insert into public.outfits (item_ids, occasion, source, name, reason, weather)
  values (v_item_ids, p_occasion, p_source, p_name, p_reason, nullif(p_weather, 'null'::jsonb))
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

comment on function public.log_wear is 'Records a worn look (outfit + wear_log) in one transaction, with the look''s occasion, name, reason, source and weather on the outfit. Same look, same day, even from concurrent calls: returns the existing row unchanged.';

-- -----------------------------------------------------------------------------
-- Privileges
-- A new function is executable by PUBLIC until revoked, so state it exactly,
-- as init does for the version this replaces. fit_checks' new columns are
-- covered by its existing table-level grants and policies: a table privilege
-- applies to every column, including ones added later.
-- -----------------------------------------------------------------------------

revoke execute on function public.log_wear(uuid[], date, text, text, text, text, jsonb) from public, anon;
grant execute on function public.log_wear(uuid[], date, text, text, text, text, jsonb) to authenticated;
