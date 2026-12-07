-- Row Level Security, privileges + integrity tests. Run with: supabase test db
-- Everything happens in one transaction and is rolled back.
begin;

create extension if not exists pgtap with schema extensions;

select plan(46);

-- -----------------------------------------------------------------------------
-- Fixtures: two users, A (owner) and B (intruder)
-- -----------------------------------------------------------------------------

insert into auth.users (id, email, aud, role)
values
  ('11111111-1111-4111-8111-111111111111', 'a@guapo.test', 'authenticated', 'authenticated'),
  ('22222222-2222-4222-8222-222222222222', 'b@guapo.test', 'authenticated', 'authenticated');

-- -----------------------------------------------------------------------------
-- Structure
-- -----------------------------------------------------------------------------

select is(
  (select count(*)::integer
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  0,
  'every table in public has RLS enabled'
);

select is(
  (select public from storage.buckets where id = 'closet'),
  false,
  'the closet bucket is private'
);

select ok(
  (select reloptions @> array['security_invoker=true']
     from pg_class where oid = 'public.item_wear_stats'::regclass),
  'item_wear_stats runs with the caller''s RLS'
);

-- Privileges: the Data API roles get exactly what the policies allow. Hosted
-- projects grant nothing by default, so a missing GRANT is a 42501 in the app.
select table_privs_are('public', 'items', 'authenticated',
  array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'authenticated may read, add, edit and delete items');
select table_privs_are('public', 'fit_profile', 'authenticated',
  array['SELECT', 'INSERT', 'UPDATE'],
  'authenticated may read and upsert its fit profile, not delete it');
select table_privs_are('public', 'outfits', 'authenticated',
  array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'authenticated may read, add, edit and delete outfits');
select table_privs_are('public', 'wear_log', 'authenticated',
  array['SELECT', 'INSERT', 'DELETE'],
  'authenticated may append to and undo the wear log, never edit it');
select table_privs_are('public', 'fit_checks', 'authenticated',
  array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'authenticated may read, add, edit and delete fit checks');
select table_privs_are('public', 'item_wear_stats', 'authenticated',
  array['SELECT'],
  'authenticated may only read item_wear_stats');

select is_empty(
  $$ select c.relname
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') $$,
  'anon has no privilege on any table or view in public'
);

-- log_wear's current signature (v1 migration); 02_v1_stylist covers the rest of it.
select function_privs_are('public', 'log_wear',
  array['uuid[]', 'date', 'text', 'text', 'text', 'text', 'jsonb'], 'authenticated',
  array['EXECUTE'], 'authenticated may call log_wear');
select function_privs_are('public', 'log_wear',
  array['uuid[]', 'date', 'text', 'text', 'text', 'text', 'jsonb'], 'anon',
  array[]::text[], 'anon may not call log_wear');

-- -----------------------------------------------------------------------------
-- As user A
-- -----------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';

select lives_ok(
  $$ insert into public.items (id, image_path, cutout_path, name, category, colors, seasons, vibe)
     values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
             '11111111-1111-4111-8111-111111111111/items/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/original.jpg',
             '11111111-1111-4111-8111-111111111111/items/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cutout.png',
             'Oatmeal crewneck', 'top', array['oatmeal'], array['fall','winter'], array['minimal']) $$,
  'owner can add an item'
);

select is(
  (select owner_id from public.items where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  '11111111-1111-4111-8111-111111111111'::uuid,
  'owner_id defaults to auth.uid()'
);

select lives_ok(
  $$ insert into public.items (id, image_path, cutout_path, name, category, colors)
     values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
             '11111111-1111-4111-8111-111111111111/items/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/original.jpg',
             '11111111-1111-4111-8111-111111111111/items/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/cutout.png',
             'Grey wide-leg trousers', 'bottom', array['grey']) $$,
  'owner can add a second item'
);

select throws_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors)
     values ('22222222-2222-4222-8222-222222222222/items/x/original.jpg',
             '22222222-2222-4222-8222-222222222222/items/x/cutout.png', 'Sneaky', 'top', array['black']) $$,
  '23514', null,
  'an item cannot point at another user''s storage folder'
);

select throws_ok(
  $$ insert into public.items (owner_id, image_path, cutout_path, name, category, colors)
     values ('22222222-2222-4222-8222-222222222222',
             '22222222-2222-4222-8222-222222222222/items/x/original.jpg',
             '22222222-2222-4222-8222-222222222222/items/x/cutout.png', 'Gift', 'top', array['black']) $$,
  '42501', null,
  'an item cannot be created on behalf of another user'
);

select throws_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors)
     values ('11111111-1111-4111-8111-111111111111/a.jpg', '11111111-1111-4111-8111-111111111111/a.png',
             'Hat', 'hat', array['black']) $$,
  '23514', null,
  'unknown categories are rejected'
);

select throws_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors, formality)
     values ('11111111-1111-4111-8111-111111111111/a.jpg', '11111111-1111-4111-8111-111111111111/a.png',
             'Tux', 'full_body', array['black'], 6) $$,
  '23514', null,
  'formality is bounded to 1–5'
);

select throws_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors)
     values ('11111111-1111-4111-8111-111111111111/a.jpg', '11111111-1111-4111-8111-111111111111/a.png',
             'Ghost', 'top', array[]::text[]) $$,
  '23514', null,
  'an item needs at least one color'
);

select throws_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors, seasons)
     values ('11111111-1111-4111-8111-111111111111/a.jpg', '11111111-1111-4111-8111-111111111111/a.png',
             'Odd', 'top', array['black'], array['monsoon']) $$,
  '23514', null,
  'unknown seasons are rejected'
);

select throws_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors)
     values ('11111111-1111-4111-8111-111111111111/a.jpg', '11111111-1111-4111-8111-111111111111/a.png',
             'Odd', 'top', array['black', 'chartreuse']) $$,
  '23514', null,
  'colors outside the taxonomy are rejected'
);

select throws_ok(
  $$ insert into public.items (image_path, cutout_path, name, category, colors, vibe)
     values ('11111111-1111-4111-8111-111111111111/a.jpg', '11111111-1111-4111-8111-111111111111/a.png',
             'Odd', 'top', array['black'], array['minimal', 'cottagecore']) $$,
  '23514', null,
  'vibes outside the taxonomy are rejected'
);

-- Wear log
select lives_ok(
  $$ select public.log_wear(
       array['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']::uuid[],
       current_date, 'class') $$,
  'owner can log a worn look'
);

select lives_ok(
  $$ select public.log_wear(
       array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']::uuid[],
       current_date, 'class') $$,
  'logging the same look again the same day succeeds'
);

select is(
  (select count(*)::integer from public.wear_log),
  1,
  '…but is idempotent (one wear_log row, item order ignored)'
);

select is(
  (select count(*)::integer from public.outfits),
  1,
  '…and creates exactly one outfit'
);

select is(
  (select wear_count from public.item_wear_stats where item_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  1,
  'item_wear_stats counts wears'
);

select is(
  (select last_worn_on from public.item_wear_stats where item_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  current_date,
  'item_wear_stats reports the last worn day'
);

select throws_ok(
  $$ select public.log_wear(array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']::uuid[], current_date + 30) $$,
  '22023', null,
  'wears cannot be logged in the future'
);

select throws_ok(
  $$ insert into public.wear_log (worn_on, item_ids)
     values (current_date, array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']::uuid[]) $$,
  '23514', null,
  'duplicate item ids in a look are rejected'
);

select lives_ok(
  $$ insert into public.fit_profile (height_cm, notes) values (183, array['long torso']) $$,
  'owner can create their fit profile'
);

-- Every stored path must sit in the owner's storage folder, not just items'.
select lives_ok(
  $$ update public.fit_profile
        set base_photo_paths = array['11111111-1111-4111-8111-111111111111/profile/front.jpg'] $$,
  'fit profile photos can live in the owner''s folder'
);

select throws_ok(
  $$ update public.fit_profile
        set base_photo_paths = array['11111111-1111-4111-8111-111111111111/profile/front.jpg',
                                     '22222222-2222-4222-8222-222222222222/profile/front.jpg'] $$,
  '23514', null,
  'a fit profile photo cannot point at another user''s folder'
);

select throws_ok(
  $$ insert into public.outfits (item_ids, collage_path)
     values (array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']::uuid[],
             '22222222-2222-4222-8222-222222222222/collages/x.png') $$,
  '23514', null,
  'an outfit collage cannot point at another user''s folder'
);

select throws_ok(
  $$ insert into public.fit_checks (photo_path)
     values ('22222222-2222-4222-8222-222222222222/fit-checks/x.jpg') $$,
  '23514', null,
  'a fit check photo cannot point at another user''s folder'
);

-- Storage
select lives_ok(
  $$ insert into storage.objects (bucket_id, name)
     values ('closet', '11111111-1111-4111-8111-111111111111/items/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cutout.png') $$,
  'owner can write inside their own folder'
);

select throws_ok(
  $$ insert into storage.objects (bucket_id, name)
     values ('closet', '22222222-2222-4222-8222-222222222222/items/x/cutout.png') $$,
  '42501', null,
  'owner cannot write into another user''s folder'
);

-- -----------------------------------------------------------------------------
-- As user B: A's closet is invisible and untouchable
-- -----------------------------------------------------------------------------

set local request.jwt.claims to '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}';

select is_empty($$ select 1 from public.items $$, 'another user sees no items');
select is_empty($$ select 1 from public.item_wear_stats $$, 'another user sees no wear stats');
select is_empty($$ select 1 from public.wear_log $$, 'another user sees no wear log');
select is_empty($$ select 1 from public.fit_profile $$, 'another user sees no fit profile');
select is_empty(
  $$ select 1 from storage.objects where bucket_id = 'closet' $$,
  'another user sees no photos'
);

select is_empty(
  $$ update public.items set name = 'pwned' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' returning 1 $$,
  'another user cannot update the item'
);

select throws_ok(
  $$ select public.log_wear(array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']::uuid[], current_date) $$,
  '23503', null,
  'another user cannot log a wear with someone else''s items'
);

-- -----------------------------------------------------------------------------
-- As anon: nothing
-- -----------------------------------------------------------------------------

set local role anon;
set local request.jwt.claims to '{"role":"anon"}';

select throws_ok(
  $$ select 1 from public.items $$,
  '42501', null,
  'anon cannot read items at all'
);

select * from finish();
rollback;
