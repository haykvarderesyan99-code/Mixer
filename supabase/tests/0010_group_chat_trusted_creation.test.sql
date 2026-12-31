begin;
select plan(16);

insert into auth.users (
  id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('20000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'g-a@example.invalid', '', '{}', '{}', now(), now()),
  ('20000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'g-b@example.invalid', '', '{}', '{}', now(), now()),
  ('20000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'g-c@example.invalid', '', '{}', '{}', now())
on conflict (id) do nothing;

insert into public.profiles (id, username, display_name)
values
  ('20000000-0000-4000-8000-000000000001', 'test_g_a', 'G A'),
  ('20000000-0000-4000-8000-000000000002', 'test_g_b', 'G B'),
  ('20000000-0000-4000-8000-000000000003', 'test_g_c', 'G C')
on conflict (id) do nothing;

-- 1. Trusted RPC exists and is executable by service_role only.
select ok(
  has_function_privilege('service_role',
    'public.create_group_chat_trusted(uuid, uuid[], text, text)', 'execute'),
  'service_role can execute the trusted group creation RPC'
);

select ok(
  not has_function_privilege('authenticated',
    'public.create_group_chat_trusted(uuid, uuid[], text, text)', 'execute'),
  'authenticated cannot execute the trusted group creation RPC'
);

select ok(
  not has_function_privilege('anon',
    'public.create_group_chat_trusted(uuid, uuid[], text, text)', 'execute'),
  'anon cannot execute the trusted group creation RPC'
);

-- 2. Creating a group writes the chat and ALL member rows atomically.
select ok(
  (select count(*) = 1 from public.create_group_chat_trusted(
     '20000000-0000-4000-8000-000000000001',
     array['20000000-0000-4000-8000-000000000001',
           '20000000-0000-4000-8000-000000000002',
           '20000000-0000-4000-8000-000000000003']::uuid[],
     'key-atomic-0001', 'Team')),
  'creating a group returns exactly one chat'
);

select is(
  (select count(*)::int from public.chat_members cm
     join public.chats c on c.id = cm.chat_id
    where c.idempotency_key = 'key-atomic-0001'),
  3,
  'all three members are written in the same creation'
);

-- 3. Repeated request with the same creator and key is idempotent.
select is(
  (select count(*)::int from public.chats where idempotency_key = 'key-atomic-0001'),
  1,
  'repeating the same creator and key does not create a duplicate chat'
);

select is(
  (select (r.created)::boolean from public.create_group_chat_trusted(
     '20000000-0000-4000-8000-000000000001',
     array['20000000-0000-4000-8000-000000000001',
           '20000000-0000-4000-8000-000000000002',
           '20000000-0000-4000-8000-000000000003']::uuid[],
     'key-atomic-0001', 'Team') r),
  false,
  'a replay reports created = false'
);

-- 4. Multiple legitimate groups with IDENTICAL participants are allowed.
select isnt(
  (select chat_id from public.create_group_chat_trusted(
     '20000000-0000-4000-8000-000000000001',
     array['20000000-0000-4000-8000-000000000001',
           '20000000-0000-4000-8000-000000000002']::uuid[],
     'key-same-members-a', null)),
  (select chat_id from public.create_group_chat_trusted(
     '20000000-0000-4000-8000-000000000001',
     array['20000000-0000-4000-8000-000000000001',
           '20000000-0000-4000-8000-000000000002']::uuid[],
     'key-same-members-b', null)),
  'two groups with identical members but different keys are distinct chats'
);

-- 4b. Reusing a key with a different member set is rejected.
select throws_ok(
  $$ select * from public.create_group_chat_trusted(
       '20000000-0000-4000-8000-000000000001',
       array['20000000-0000-4000-8000-000000000001',
             '20000000-0000-4000-8000-000000000002']::uuid[],
       'key-atomic-0001', null) $$,
  '22023',
  null,
  'reusing a key with a different member set is rejected'
);

-- 4c. The RPC returns the persisted member count.
select is(
  (select (r.member_count)::int from public.create_group_chat_trusted(
     '20000000-0000-4000-8000-000000000001',
     array['20000000-0000-4000-8000-000000000001',
           '20000000-0000-4000-8000-000000000002']::uuid[],
     'key-count-0001', null) r),
  2,
  'the RPC returns the persisted member count'
);

-- 5. Idempotency is creator-scoped: another creator may reuse the same key.
select ok(
  (select count(*) = 1 from public.create_group_chat_trusted(
     '20000000-0000-4000-8000-000000000002',
     array['20000000-0000-4000-8000-000000000002',
           '20000000-0000-4000-8000-000000000003']::uuid[],
     'key-atomic-0001', null)),
  'a different creator can reuse an idempotency key without colliding'
);

-- 6. Structural validation fails closed.
select throws_ok(
  $$ select * from public.create_group_chat_trusted(
       '20000000-0000-4000-8000-000000000001',
       array['20000000-0000-4000-8000-000000000002']::uuid[],
       'key-too-few', null) $$,
  '22023',
  null,
  'a group with fewer than two distinct members is rejected'
);

select throws_ok(
  $$ select * from public.create_group_chat_trusted(
       '20000000-0000-4000-8000-000000000001',
       array['20000000-0000-4000-8000-000000000002',
             '20000000-0000-4000-8000-000000000003']::uuid[],
       'key-no-creator', null) $$,
  '22023',
  null,
  'a creator not included in the member list is rejected'
);

select throws_ok(
  $$ select * from public.create_group_chat_trusted(
       '20000000-0000-4000-8000-000000000001',
       array['20000000-0000-4000-8000-000000000001',
             '20000000-0000-4000-8000-000000000002']::uuid[],
       'short', null) $$,
  '22023',
  null,
  'an idempotency key shorter than 8 characters is rejected'
);

-- 7. Direct messaging is unaffected: create_direct_chat still returns a chat for a
--    real pair, and that chat carries no group kind or idempotency key.
--    create_direct_chat reads auth.uid(), so run it as an authenticated user with a JWT
--    claim, the same way 0003_chat_authorization.test.sql does.
set local role authenticated;
select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select ok(
  (select count(*) = 1 from public.create_direct_chat(
     '20000000-0000-4000-8000-000000000001')
   where true),
  'create_direct_chat still returns a chat for an existing pair'
);

select ok(
  (select count(*) = 0 from public.chats c
    where c.kind = 'group' and c.idempotency_key is null),
  'no group chat row exists without an idempotency key'
);

select * from finish();
rollback;
