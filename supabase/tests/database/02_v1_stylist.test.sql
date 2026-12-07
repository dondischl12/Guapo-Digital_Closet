-- v1 stylist schema: log_wear with outfit details, fit_checks' new columns,
-- and the occasion CHECKs. Run with: supabase test db
-- Everything happens in one transaction and is rolled back. The users and
-- items differ from 01's, so the two files never share a fixture.
begin;

create extension if not exists pgtap with schema extensions;

select plan(45);

-- -----------------------------------------------------------------------------
-- Fixtures: C (owner) and D (intruder)
-- -----------------------------------------------------------------------------

insert into auth.users (id, email, aud, role)
values
  ('33333333-3333-4333-8333-333333333333', 'c@guapo.test', 'authenticated', 'authenticated'),
  ('44444444-4444-4444-8444-444444444444', 'd@guapo.test', 'authenticated', 'authenticated');

-- -----------------------------------------------------------------------------
-- Structure
-- -----------------------------------------------------------------------------

select hasnt_function('public', 'log_wear', array['uuid[]', 'date', 'text'],
  'the three-argument log_wear is gone');
select has_function('public', 'log_wear',
  array['uuid[]', 'date', 'text', 'text', 'text', 'text', 'jsonb'],
  'log_wear takes the look''s occasion, name, reason, source and weather');
select is(
  (select count(*)::integer
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'log_wear'),
  1,
  'log_wear has one signature, so PostgREST never has to choose an overload'
);
select isnt_definer('public', 'log_wear',
  array['uuid[]', 'date', 'text', 'text', 'text', 'text', 'jsonb'],
  'log_wear runs as the caller, under their RLS');
select function_privs_are('public', 'log_wear',
  array['uuid[]', 'date', 'text', 'text', 'text', 'text', 'jsonb'], 'authenticated',
  array['EXECUTE'], 'authenticated may call the new log_wear');
select function_privs_are('public', 'log_wear',
  array['uuid[]', 'date', 'text', 'text', 'text', 'text', 'jsonb'], 'anon',
  array[]::text[], 'anon may not call the new log_wear (nor may PUBLIC, which anon inherits)');

select col_type_is('public', 'fit_checks', 'headline', 'text', 'fit_checks.headline is text');
select col_type_is('public', 'fit_checks', 'points', 'jsonb', 'fit_checks.points is jsonb');
select col_not_null('public', 'fit_checks', 'points', 'fit_checks.points is never null');
select col_type_is('public', 'fit_checks', 'occasion', 'text', 'fit_checks.occasion is text');

select is(
  (select count(*)::integer
     from pg_constraint c
    where c.conrelid = 'public.outfits'::regclass
      and c.contype = 'c'
      and c.conkey = array[(select a.attnum
                              from pg_attribute a
                             where a.attrelid = 'public.outfits'::regclass
                               and a.attname = 'occasion')]),
  1,
  'outfits.occasion has one CHECK: the occasions list replaced the length check'
);

-- -----------------------------------------------------------------------------
-- As user C
-- -----------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}';

insert into public.items (id, image_path, cutout_path, name, category, colors)
values
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc',
   '33333333-3333-4333-8333-333333333333/items/cccccccc-cccc-4ccc-8ccc-cccccccccccc/original.jpg',
   '33333333-3333-4333-8333-333333333333/items/cccccccc-cccc-4ccc-8ccc-cccccccccccc/cutout.png',
   'Oatmeal crewneck', 'top', array['oatmeal']),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
   '33333333-3333-4333-8333-333333333333/items/dddddddd-dddd-4ddd-8ddd-dddddddddddd/original.jpg',
   '33333333-3333-4333-8333-333333333333/items/dddddddd-dddd-4ddd-8ddd-dddddddddddd/cutout.png',
   'Grey wide-leg trousers', 'bottom', array['grey']),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
   '33333333-3333-4333-8333-333333333333/items/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/original.jpg',
   '33333333-3333-4333-8333-333333333333/items/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/cutout.png',
   'Brown suede loafers', 'shoes', array['brown']);

-- log_wear with details

select lives_ok(
  $$ select public.log_wear(
       array['cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
             'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee']::uuid[],
       current_date, 'date', 'The quiet layer', 'Oatmeal over grey keeps it soft.', 'generated',
       '{"summary": "6-11 C, rain from 3 pm", "low_c": 6, "high_c": 11, "wet": true, "windy": false}') $$,
  'owner can log a generated look with its details'
);

select results_eq(
  $$ select o.occasion, o.name, o.reason, o.source, o.weather
       from public.outfits o
       join public.wear_log w on w.outfit_id = o.id
      where w.worn_on = current_date $$,
  $$ values ('date'::text, 'The quiet layer'::text, 'Oatmeal over grey keeps it soft.'::text,
             'generated'::text,
             '{"summary": "6-11 C, rain from 3 pm", "low_c": 6, "high_c": 11, "wet": true, "windy": false}'::jsonb) $$,
  'the details are stored on the outfit log_wear creates'
);

select is(
  (select (public.log_wear(
            array['eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                  'cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[],
            current_date, 'work', 'Another name', null, 'manual', null)).id),
  (select id from public.wear_log where worn_on = current_date),
  'logging the same look again the same day returns the existing row'
);

select results_eq(
  $$ select o.occasion, o.name, o.reason, o.source, o.weather
       from public.outfits o
       join public.wear_log w on w.outfit_id = o.id
      where w.worn_on = current_date $$,
  $$ values ('date'::text, 'The quiet layer'::text, 'Oatmeal over grey keeps it soft.'::text,
             'generated'::text,
             '{"summary": "6-11 C, rain from 3 pm", "low_c": 6, "high_c": 11, "wet": true, "windy": false}'::jsonb) $$,
  '…and leaves its outfit''s details unchanged'
);

select is((select count(*)::integer from public.outfits), 1, '…and creates no second outfit');
select is((select count(*)::integer from public.wear_log), 1, '…and no second wear_log row');

select throws_ok(
  $$ select public.log_wear(p_item_ids => array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[],
                            p_worn_on => current_date - 1, p_source => 'ai') $$,
  '22023', null,
  'source must be manual or generated'
);

select throws_ok(
  $$ select public.log_wear(p_item_ids => array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[],
                            p_worn_on => current_date - 1, p_source => null) $$,
  '22023', null,
  'a null source is rejected'
);

select throws_ok(
  $$ select public.log_wear(p_item_ids => array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[],
                            p_worn_on => current_date - 1, p_name => repeat('x', 61)) $$,
  '22023', null,
  'a name longer than 60 characters is rejected'
);

select throws_ok(
  $$ select public.log_wear(p_item_ids => array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[],
                            p_worn_on => current_date - 1, p_reason => repeat('x', 401)) $$,
  '22023', null,
  'a reason longer than 400 characters is rejected'
);

select throws_ok(
  $$ select public.log_wear(p_item_ids => array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[],
                            p_worn_on => current_date - 1, p_weather => '[1, 2]'::jsonb) $$,
  '22023', null,
  'weather must be a JSON object'
);

select throws_ok(
  $$ select public.log_wear(
       p_item_ids => array['cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                           'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee']::uuid[],
       p_worn_on => current_date, p_source => 'ai') $$,
  '22023', null,
  'arguments are checked even when the look is already logged'
);

select throws_ok(
  $$ select public.log_wear(p_item_ids => array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[],
                            p_worn_on => current_date - 1, p_occasion => 'brunch') $$,
  '23514', null,
  'log_wear rejects an occasion outside the taxonomy'
);

select lives_ok(
  $$ select public.log_wear(p_item_ids => array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[],
                            p_worn_on => current_date - 2, p_occasion => null) $$,
  'the v0 app''s call (three named arguments) still works'
);

select results_eq(
  $$ select o.source, o.name, o.reason, o.weather
       from public.outfits o
       join public.wear_log w on w.outfit_id = o.id
      where w.worn_on = current_date - 2 $$,
  $$ values ('manual'::text, null::text, null::text, null::jsonb) $$,
  'without details, a look is logged as manual with no name, reason or weather'
);

select lives_ok(
  $$ select public.log_wear(p_item_ids => array['dddddddd-dddd-4ddd-8ddd-dddddddddddd']::uuid[],
                            p_worn_on => current_date - 3, p_weather => 'null'::jsonb) $$,
  'a JSON null weather is accepted'
);

select is(
  (select o.weather
     from public.outfits o
     join public.wear_log w on w.outfit_id = o.id
    where w.worn_on = current_date - 3),
  null::jsonb,
  '…and stored as no weather'
);

-- Occasions on outfits

select lives_ok(
  $$ insert into public.outfits (item_ids, occasion)
     values (array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[], 'going_out') $$,
  'an outfit takes an occasion from the taxonomy'
);

select throws_ok(
  $$ insert into public.outfits (item_ids, occasion)
     values (array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[], 'brunch') $$,
  '23514', null,
  'an outfit rejects an occasion outside the taxonomy'
);

-- fit_checks

select lives_ok(
  $$ insert into public.fit_checks (id, item_ids, verdict, headline, points, occasion)
     values ('ffffffff-ffff-4fff-8fff-ffffffffffff',
             array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[],
             'adjust', 'Sharp, but the hem is fighting you',
             '[{"x": 0.46, "y": 0.58, "kind": "issue", "title": "Hem stops at the hip",
                "detail": "It ends where the trousers start.", "fix": "Tuck the front.", "ref": "c1"}]',
             'date') $$,
  'owner can save a fit check with its headline, points and occasion'
);

insert into public.fit_checks (id, verdict)
values ('abababab-abab-4bab-8bab-abababababab', 'works');

select is(
  (select points from public.fit_checks where id = 'abababab-abab-4bab-8bab-abababababab'),
  '[]'::jsonb,
  'points default to an empty array'
);

select throws_ok(
  $$ insert into public.fit_checks (headline) values (repeat('x', 81)) $$,
  '23514', null,
  'a headline longer than 80 characters is rejected'
);

select throws_ok(
  $$ insert into public.fit_checks (points) values ('{"x": 0.5}') $$,
  '23514', null,
  'points must be a JSON array'
);

select throws_ok(
  $$ insert into public.fit_checks (points)
     values ((select jsonb_agg(i) from generate_series(1, 6) as g (i))) $$,
  '23514', null,
  'a fit check has at most 5 points'
);

select throws_ok(
  $$ insert into public.fit_checks (points) values (null) $$,
  '23502', null,
  'points cannot be null'
);

select throws_ok(
  $$ insert into public.fit_checks (occasion) values ('brunch') $$,
  '23514', null,
  'a fit check rejects an occasion outside the taxonomy'
);

-- -----------------------------------------------------------------------------
-- As user D: C's fit checks and outfits are invisible and untouchable
-- -----------------------------------------------------------------------------

set local request.jwt.claims to '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}';

select is_empty($$ select 1 from public.fit_checks $$, 'another user sees no fit checks');

select is_empty(
  $$ update public.fit_checks set headline = 'pwned'
      where id = 'ffffffff-ffff-4fff-8fff-ffffffffffff' returning 1 $$,
  'another user cannot edit a fit check'
);

select is_empty(
  $$ delete from public.fit_checks where id = 'ffffffff-ffff-4fff-8fff-ffffffffffff' returning 1 $$,
  'another user cannot delete a fit check'
);

select throws_ok(
  $$ insert into public.fit_checks (owner_id, headline)
     values ('33333333-3333-4333-8333-333333333333', 'Gift') $$,
  '42501', null,
  'another user cannot add a fit check on the owner''s behalf'
);

select is_empty($$ select 1 from public.outfits $$, 'another user sees none of the owner''s outfits');

-- Back as C: the attempts above changed nothing.
set local request.jwt.claims to '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}';

select is(
  (select headline from public.fit_checks where id = 'ffffffff-ffff-4fff-8fff-ffffffffffff'),
  'Sharp, but the hem is fighting you',
  'the owner''s fit check is untouched'
);

-- -----------------------------------------------------------------------------
-- As anon: nothing
-- -----------------------------------------------------------------------------

set local role anon;
set local request.jwt.claims to '{"role":"anon"}';

select throws_ok(
  $$ select 1 from public.fit_checks $$,
  '42501', null,
  'anon cannot read fit checks'
);

select throws_ok(
  $$ select public.log_wear(array['cccccccc-cccc-4ccc-8ccc-cccccccccccc']::uuid[], current_date) $$,
  '42501', null,
  'anon cannot call log_wear'
);

select * from finish();
rollback;
