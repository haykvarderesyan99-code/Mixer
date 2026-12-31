-- ============================================================================
-- Mixer — 0009 group chat hardening: pgTAP tests (Supabase / PostgreSQL only)
--
-- Run with a local/disposable Supabase or PostgreSQL instance that has
-- migrations 0001, 0002, 0003, 0005, 0006, 0008 and 0009 applied.
-- (0004 is deferred and 0007 is rejected; neither is required here.)
--
-- These tests cannot run in the current sandbox: Docker/Postgres is
-- unavailable, so they are source-reviewed but not executed.
-- ============================================================================

begin;

select plan(18);

insert into auth.users (
  id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('10000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'grp-a@example.invalid', '', '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-0000000000b1', 'authenticated', 'authenticated', 'grp-b@example.invalid', '', '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated', 'grp-c@example.invalid', '', '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-0000000000d1', 'authenticated', 'authenticated', 'grp-d@example.invalid', '', '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-0000000000e1', 'authenticated', 'authenticated', 'grp-e@example.invalid', '', '{}', '{}', now(), now())
on conflict (id) do nothing;

insert into public.profiles (id, username, display_name, is_private)
values
  ('10000000-0000-4000-8000-0000000000a1', 'grp_a', 'Group A', false),
  ('10000000-0000-4000-8000-0000000000b1', 'grp_b', 'Group B', false),
  ('10000000-0000-4000-8000-0000000000c1', 'grp_c', 'Group C', true),
  ('10000000-0000-4000-8000-0000000000d1', 'grp_d', 'Group D', false),
  ('10000000-0000-4000-8000-0000000000e1', 'grp_e', 'Group E', false)
on conflict (id) do update
  set is_private = excluded.is_private;

-- ---------------------------------------------------------------------------
-- Creator A: basic creation, idempotency, order independence, and multiple
-- legitimate groups with the same member set.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-0000000000a1', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);

select set_config(
  'test.group_1',
  public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000d1']::uuid[],
    'group-key-1'
  )::text,
  true
);

select ok(current_setting('test.group_1') <> '', 'creator creates a group with a client idempotency key');

select is(
  public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000d1']::uuid[],
    'group-key-1'
  )::text,
  current_setting('test.group_1'),
  'repeated request with the same key returns the existing chat'
);

select is(
  public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000d1','10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000a1']::uuid[],
    'group-key-1'
  )::text,
  current_setting('test.group_1'),
  'repeated request is independent of member order'
);

select ok(
  public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000d1']::uuid[],
    'group-key-2'
  ) <> current_setting('test.group_1')::uuid,
  'same members with a different key create a separate legitimate group'
);

-- ---------------------------------------------------------------------------
-- Idempotency key reuse with a different member set is rejected.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000d1','10000000-0000-4000-8000-0000000000e1']::uuid[],
    'group-key-1'
  )$$,
  '22023',
  null,
  'reusing a key with different members is rejected'
);

select throws_ok(
  $$select public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000d1','10000000-0000-4000-8000-0000000000e1']::uuid[],
    'group-key-2'
  )$$,
  '22023',
  null,
  'reusing a second key with different members is rejected'
);

-- ---------------------------------------------------------------------------
-- Fail-closed privacy: a private participant is rejected, with or without a
-- hypothetical follow row (the follow graph is not authoritative here).
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000c1']::uuid[],
    'group-key-private'
  )$$,
  '42501',
  null,
  'private participant is rejected even though the requester could follow them'
);

-- The private user may still create a group where they are the owner.
select set_config(
  'test.group_private_owner',
  public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000c1','10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000d1']::uuid[],
    'group-key-private-owner'
  )::text,
  true
);

select ok(current_setting('test.group_private_owner') <> '', 'private owner can create a group with public members');

-- ---------------------------------------------------------------------------
-- Input validation: too few members, requester excluded, blank/null key,
-- nonexistent participant, duplicate members.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1']::uuid[],
    'group-key-single'
  )$$,
  '22023',
  null,
  'a single member is rejected'
);

select throws_ok(
  $$select public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000d1']::uuid[],
    'group-key-no-requester'
  )$$,
  '22023',
  null,
  'the requester must be included'
);

select throws_ok(
  $$select public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000b1']::uuid[],
    ''
  )$$,
  '22023',
  null,
  'a blank idempotency key is rejected'
);

select throws_ok(
  $$select public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000b1']::uuid[],
    null
  )$$,
  '22023',
  null,
  'a null idempotency key is rejected'
);

select throws_ok(
  $$select public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-0000000000ff']::uuid[],
    'group-key-missing'
  )$$,
  '42501',
  null,
  'a nonexistent participant is rejected without enumeration'
);

-- Duplicate entries are deduplicated; the group has distinct members only.
select set_config(
  'test.group_duplicates',
  public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000d1']::uuid[],
    'group-key-duplicates'
  )::text,
  true
);

select is(
  (select count(*)::integer from public.chat_members
   where chat_id = current_setting('test.group_duplicates')::uuid),
  3,
  'duplicate member entries are deduplicated'
);

-- ---------------------------------------------------------------------------
-- Authorization: a non-member cannot add themselves to someone else's chat.
-- ---------------------------------------------------------------------------
set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-0000000000e1', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);

select throws_ok(
  $$insert into public.chat_members (chat_id, user_id)
    values (current_setting('test.group_1')::uuid, '10000000-0000-4000-8000-0000000000e1')$$,
  '42501',
  null,
  'a non-member cannot insert themselves into an existing group'
);

-- ---------------------------------------------------------------------------
-- Direct messaging remains intact: creation is idempotent and membership works.
-- ---------------------------------------------------------------------------
set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-0000000000a1', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);

select set_config(
  'test.direct_chat',
  public.create_direct_chat('10000000-0000-4000-8000-0000000000d1')::text,
  true
);

select ok(current_setting('test.direct_chat') <> '', 'creator creates a direct chat');

select is(
  public.create_direct_chat('10000000-0000-4000-8000-0000000000d1')::text,
  current_setting('test.direct_chat'),
  'repeated direct-chat creation returns the existing chat'
);

-- Per-creator idempotency scoping: another creator may reuse the same key.
set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-0000000000b1', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);

select ok(
  public.create_group_chat(
    array['10000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000d1']::uuid[],
    'group-key-1'
  ) <> current_setting('test.group_1')::uuid,
  'idempotency keys are scoped per creator'
);

select * from finish();
rollback;