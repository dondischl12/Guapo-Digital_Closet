-- Guapo for friends: the daily AI allowances (ai_usage, reserve_ai_call,
-- release_ai_call) and the per-person closet limits. Run with: supabase test db
-- Everything happens in one transaction and is rolled back. Users E and F are
-- this file's own.
begin;

create extension if not exists pgtap with schema extensions;

select plan(38);

-- -----------------------------------------------------------------------------
-- Fixtures: E and F
-- -----------------------------------------------------------------------------

insert into auth.users (id, email, aud, role)
values
  ('55555555-5555-4555-8555-555555555555', 'e@guapo.test', 'authenticated', 'authenticated'),
  ('66666666-6666-4666-8666-666666666666', 'f@guapo.test', 'authenticated', 'authenticated');

-- -----------------------------------------------------------------------------
-- Structure and privileges
-- -----------------------------------------------------------------------------

select has_table('public', 'ai_usage', 'ai_usage exists');
select table_privs_are('public', 'ai_usage', 'authenticated', array['SELECT'],
  'a person may only read their counts, never change them');
select table_privs_are('public', 'ai_usage', 'anon', array[]::text[],
  'anon may not touch ai_usage');
select table_privs_are('public', 'ai_usage', 'service_role', array['SELECT', 'INSERT', 'UPDATE'],
  'the service role may count, and nothing more');

select function_privs_are('public', 'reserve_ai_call', array['uuid', 'text', 'integer', 'integer'],
  'service_role', array['EXECUTE'], 'the Edge Functions may reserve calls');
select function_privs_are('public', 'reserve_ai_call', array['uuid', 'text', 'integer', 'integer'],
  'authenticated', array[]::text[], 'a person may not reserve calls (or pick their own limits)');
select function_privs_are('public', 'reserve_ai_call', array['uuid', 'text', 'integer', 'integer'],
  'anon', array[]::text[], 'anon may not reserve calls');
select function_privs_are('public', 'release_ai_call', array['uuid', 'text', 'date'],
  'service_role', array['EXECUTE'], 'the Edge Functions may release calls');
select function_privs_are('public', 'release_ai_call', array['uuid', 'text', 'date'],
  'authenticated', array[]::text[], 'a person may not hand calls back to themselves');
select isnt_definer('public', 'reserve_ai_call', array['uuid', 'text', 'integer', 'integer'],
  'reserve_ai_call runs as its caller');
select isnt_definer('public', 'release_ai_call', array['uuid', 'text', 'date'],
  'release_ai_call runs as its caller');
select function_privs_are('public', 'closet_bytes_used', array[]::text[],
  'authenticated', array['EXECUTE'], 'the upload policy can measure the caller''s folder');
select function_privs_are('public', 'closet_bytes_used', array[]::text[],
  'anon', array[]::text[], 'anon may not measure folders');

-- -----------------------------------------------------------------------------
-- As the service role: counting
-- -----------------------------------------------------------------------------

set local role service_role;

select is(
  public.reserve_ai_call('55555555-5555-4555-8555-555555555555', 'style', 2, 4),
  jsonb_build_object('ok', true, 'day', (now() at time zone 'utc')::date),
  'the first call of the day is counted, on today''s UTC date'
);
select is(
  public.reserve_ai_call('55555555-5555-4555-8555-555555555555', 'style', 2, 4) ->> 'ok',
  'true',
  'so is the second, up to the person''s limit'
);
select is(
  public.reserve_ai_call('55555555-5555-4555-8555-555555555555', 'style', 2, 4),
  '{"ok": false, "scope": "person", "limit": 2}'::jsonb,
  'past the person''s limit, the call is refused and says whose limit it was'
);
select is(
  (select used from public.ai_usage
    where owner_id = '55555555-5555-4555-8555-555555555555' and feature = 'style'),
  2,
  'a refused call isn''t counted'
);
select is(
  public.reserve_ai_call('55555555-5555-4555-8555-555555555555', 'tag_item', 2, 4) ->> 'ok',
  'true',
  'each feature has its own allowance'
);
select is(
  public.reserve_ai_call('66666666-6666-4666-8666-666666666666', 'tag_item', 2, 4) ->> 'ok',
  'true',
  'another person has their own allowance'
);
select is(
  public.reserve_ai_call('66666666-6666-4666-8666-666666666666', 'fit_check', 2, 4),
  '{"ok": false, "scope": "everyone", "limit": 4}'::jsonb,
  'once everyone''s calls reach the shared cap, anyone is refused'
);
select is(
  public.reserve_ai_call('66666666-6666-4666-8666-666666666666', 'style', 0, 100),
  '{"ok": false, "scope": "person", "limit": 0}'::jsonb,
  'a limit of 0 turns a feature off'
);
select is_empty(
  $$ select 1 from public.ai_usage
      where owner_id = '66666666-6666-4666-8666-666666666666' and feature in ('style', 'fit_check') $$,
  'a refusal leaves no row behind'
);

select public.release_ai_call('55555555-5555-4555-8555-555555555555', 'style',
  (now() at time zone 'utc')::date);
select is(
  (select used from public.ai_usage
    where owner_id = '55555555-5555-4555-8555-555555555555' and feature = 'style'),
  1,
  'release hands one call back'
);
select public.release_ai_call('55555555-5555-4555-8555-555555555555', 'style',
  (now() at time zone 'utc')::date);
select public.release_ai_call('55555555-5555-4555-8555-555555555555', 'style',
  (now() at time zone 'utc')::date);
select is(
  (select used from public.ai_usage
    where owner_id = '55555555-5555-4555-8555-555555555555' and feature = 'style'),
  0,
  'a count never goes below zero'
);

select throws_ok(
  $$ select public.reserve_ai_call('55555555-5555-4555-8555-555555555555', 'try_on', 5, 5) $$,
  '22023', null,
  'an unknown feature is refused'
);
select throws_ok(
  $$ select public.reserve_ai_call('55555555-5555-4555-8555-555555555555', 'style', -1, 5) $$,
  '22023', null,
  'a negative limit is refused'
);

reset role;

-- -----------------------------------------------------------------------------
-- As E: reading counts, never writing them
-- -----------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to '{"sub":"55555555-5555-4555-8555-555555555555","role":"authenticated"}';

select results_eq(
  $$ select feature, used from public.ai_usage order by feature $$,
  $$ values ('style'::text, 0), ('tag_item'::text, 1) $$,
  'a person sees their own counts and nobody else''s'
);
select throws_ok(
  $$ select public.reserve_ai_call('55555555-5555-4555-8555-555555555555', 'style', 1000, 1000) $$,
  '42501', null,
  'a person cannot reserve calls with limits of their choosing'
);
select throws_ok(
  $$ update public.ai_usage set used = 0 $$,
  '42501', null,
  'a person cannot reset their counts'
);
select throws_ok(
  $$ insert into public.ai_usage (owner_id, day, feature, used)
     values ('55555555-5555-4555-8555-555555555555', current_date, 'style', 0) $$,
  '42501', null,
  'a person cannot add counts'
);

-- -----------------------------------------------------------------------------
-- A closet holds at most 500 pieces
-- -----------------------------------------------------------------------------

reset role;

-- 499 of E's pieces, written as the table owner (the trigger still runs).
insert into public.items (owner_id, image_path, cutout_path, name, category, colors)
select '55555555-5555-4555-8555-555555555555',
       '55555555-5555-4555-8555-555555555555/items/' || n || '/original.jpg',
       '55555555-5555-4555-8555-555555555555/items/' || n || '/cutout.png',
       'Piece ' || n, 'top', array['navy']
  from generate_series(1, 499) as n;

set local role authenticated;
set local request.jwt.claims to '{"sub":"55555555-5555-4555-8555-555555555555","role":"authenticated"}';

select lives_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors)
     values ('55555555-5555-4555-8555-555555555555/items/500/original.jpg',
             '55555555-5555-4555-8555-555555555555/items/500/cutout.png',
             'Piece 500', 'top', array['navy']) $$,
  'the 500th piece fits'
);
select throws_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors)
     values ('55555555-5555-4555-8555-555555555555/items/501/original.jpg',
             '55555555-5555-4555-8555-555555555555/items/501/cutout.png',
             'Piece 501', 'top', array['navy']) $$,
  '54000', 'a closet holds at most 500 pieces',
  'the 501st is refused with a code the apps can name'
);

set local request.jwt.claims to '{"sub":"66666666-6666-4666-8666-666666666666","role":"authenticated"}';

select lives_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors)
     values ('66666666-6666-4666-8666-666666666666/items/1/original.jpg',
             '66666666-6666-4666-8666-666666666666/items/1/cutout.png',
             'Grey tee', 'top', array['grey']) $$,
  'someone else''s full closet doesn''t limit yours'
);

-- -----------------------------------------------------------------------------
-- One person's photos stay under 250 MB
-- -----------------------------------------------------------------------------

reset role;

-- 249 MB already in E's folder.
insert into storage.objects (bucket_id, name, metadata)
values ('closet', '55555555-5555-4555-8555-555555555555/items/1/original.jpg',
        jsonb_build_object('size', 249 * 1024 * 1024));

set local role authenticated;
set local request.jwt.claims to '{"sub":"55555555-5555-4555-8555-555555555555","role":"authenticated"}';

select is(public.closet_bytes_used(), (249 * 1024 * 1024)::bigint,
  'closet_bytes_used measures the caller''s folder');
select lives_ok(
  $$ insert into storage.objects (bucket_id, name, metadata)
     values ('closet', '55555555-5555-4555-8555-555555555555/items/2/original.jpg',
             jsonb_build_object('size', 2 * 1024 * 1024)) $$,
  'an upload is allowed while the folder is under 250 MB'
);
select throws_ok(
  $$ insert into storage.objects (bucket_id, name)
     values ('closet', '55555555-5555-4555-8555-555555555555/items/3/original.jpg') $$,
  '42501', null,
  'once the folder reaches 250 MB, uploads are refused'
);

set local request.jwt.claims to '{"sub":"66666666-6666-4666-8666-666666666666","role":"authenticated"}';

select is(public.closet_bytes_used(), 0::bigint, 'another person''s photos don''t count as yours');
select lives_ok(
  $$ insert into storage.objects (bucket_id, name)
     values ('closet', '66666666-6666-4666-8666-666666666666/items/1/original.jpg') $$,
  'someone else''s full folder doesn''t limit yours'
);

select * from finish();
rollback;
