begin;

select plan(11);

insert into auth.users (
  id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'mixer-a@example.invalid', '', '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'mixer-b@example.invalid', '', '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'mixer-c@example.invalid', '', '{}', '{}', now(), now())
on conflict (id) do nothing;

insert into public.profiles (id, username, display_name)
values
  ('10000000-0000-4000-8000-000000000001', 'test_mixer_a', 'Test A'),
  ('10000000-0000-4000-8000-000000000002', 'test_mixer_b', 'Test B'),
  ('10000000-0000-4000-8000-000000000003', 'test_mixer_c', 'Test C')
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config(
  'test.chat_id',
  public.create_direct_chat('10000000-0000-4000-8000-000000000002')::text,
  true
);

select ok(current_setting('test.chat_id') <> '', 'authenticated user creates a direct chat');
select is(
  public.create_direct_chat('10000000-0000-4000-8000-000000000002')::text,
  current_setting('test.chat_id'),
  'repeated direct-chat creation returns the existing chat'
);
select ok(public.is_chat_member(current_setting('test.chat_id')::uuid), 'creator is a member');

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select ok(public.is_chat_member(current_setting('test.chat_id')::uuid), 'partner is a member');

reset role;
insert into public.messages (id, chat_id, sender_id, content)
values (
  '20000000-0000-4000-8000-000000000001',
  current_setting('test.chat_id')::uuid,
  '10000000-0000-4000-8000-000000000001',
  'authorized test message'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(
  (select count(*)::integer from public.messages where id = '20000000-0000-4000-8000-000000000001'),
  1,
  'chat member can read messages'
);

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select ok(not public.is_chat_member(current_setting('test.chat_id')::uuid), 'non-member is not authorized');
select is(
  (select count(*)::integer from public.messages where id = '20000000-0000-4000-8000-000000000001'),
  0,
  'non-member cannot read messages'
);
select throws_ok(
  $$insert into public.chat_members (chat_id, user_id)
    values (current_setting('test.chat_id')::uuid, '10000000-0000-4000-8000-000000000003')$$,
  '42501',
  null,
  'non-member cannot add themselves to a chat'
);
select throws_ok(
  $$insert into public.messages (chat_id, sender_id, content)
    values (current_setting('test.chat_id')::uuid, '10000000-0000-4000-8000-000000000003', 'unauthorized')$$,
  '42501',
  null,
  'non-member cannot insert a message'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$insert into public.messages (chat_id, sender_id, content)
    values (current_setting('test.chat_id')::uuid, '10000000-0000-4000-8000-000000000002', 'spoofed sender')$$,
  '42501',
  null,
  'member cannot spoof another sender identity'
);

reset role;
delete from public.chat_members
where chat_id = current_setting('test.chat_id')::uuid
  and user_id = '10000000-0000-4000-8000-000000000002';

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(
  (select count(*)::integer from public.messages where id = '20000000-0000-4000-8000-000000000001'),
  0,
  'revoked member cannot read prior messages'
);

select * from finish();
rollback;
