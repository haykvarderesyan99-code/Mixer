begin;

select plan(8);

insert into auth.users (
  id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('10000000-0000-4000-8000-000000000011', 'authenticated', 'authenticated', 'privacy-a@example.invalid', '', '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-000000000012', 'authenticated', 'authenticated', 'privacy-b@example.invalid', '', '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-000000000013', 'authenticated', 'authenticated', 'privacy-c@example.invalid', '', '{}', '{}', now(), now())
on conflict (id) do nothing;

insert into public.profiles (id, username, is_private)
values
  ('10000000-0000-4000-8000-000000000011', 'privacy_a', false),
  ('10000000-0000-4000-8000-000000000012', 'privacy_b', true),
  ('10000000-0000-4000-8000-000000000013', 'privacy_c', false)
on conflict (id) do update
set is_private = excluded.is_private;

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000011', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated"}', true);

select is(
  (select count(*)::integer from public.profiles where id = '10000000-0000-4000-8000-000000000011'),
  1,
  'user can read own profile'
);

select is(
  (select count(*)::integer from public.profiles where id = '10000000-0000-4000-8000-000000000013'),
  1,
  'authenticated user can read public profile'
);

select is(
  (select count(*)::integer from public.profiles where id = '10000000-0000-4000-8000-000000000012'),
  0,
  'unrelated user cannot read private profile'
);

reset role;
insert into public.chats (
  id, created_by, direct_participant_low, direct_participant_high
)
values (
  '30000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000011',
  '10000000-0000-4000-8000-000000000011',
  '10000000-0000-4000-8000-000000000012'
)
on conflict (id) do nothing;
insert into public.chat_members (chat_id, user_id)
values
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000011'),
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000012')
on conflict (chat_id, user_id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000011', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated"}', true);

select is(
  (select count(*)::integer from public.profiles where id = '10000000-0000-4000-8000-000000000012'),
  0,
  'sharing a chat does not expose a private profile'
);

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000013', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000013","role":"authenticated"}', true);
select throws_ok(
  $$select public.create_direct_chat('10000000-0000-4000-8000-000000000012')$$,
  '42501',
  null,
  'known private profile ID cannot be used to create a new direct chat'
);

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000011', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select is(
  public.create_direct_chat('10000000-0000-4000-8000-000000000012')::text,
  '30000000-0000-4000-8000-000000000001',
  'existing conversation member can reopen a conversation after profile privacy is enabled'
);

reset role;
delete from public.chat_members
where chat_id = '30000000-0000-4000-8000-000000000001'
  and user_id = '10000000-0000-4000-8000-000000000011';
set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000011', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select throws_ok(
  $$select public.create_direct_chat('10000000-0000-4000-8000-000000000012')$$,
  '42501',
  null,
  'removed conversation membership cannot be restored through the RPC'
);
select ok(
  not public.is_chat_member('30000000-0000-4000-8000-000000000001'),
  'failed reopen leaves the removed membership absent'
);

select * from finish();
rollback;
