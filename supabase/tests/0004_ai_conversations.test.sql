begin;

select plan(20);

insert into auth.users (
  id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('30000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'mixer-ai-a@example.invalid', '', '{}', '{}', now(), now()),
  ('30000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'mixer-ai-b@example.invalid', '', '{}', '{}', now(), now())
on conflict (id) do nothing;

insert into public.profiles (id, username, display_name)
values
  ('30000000-0000-4000-8000-000000000001', 'test_ai_a', 'Test AI A'),
  ('30000000-0000-4000-8000-000000000002', 'test_ai_b', 'Test AI B')
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

insert into public.ai_conversations (id, user_id, title)
values (
  '31000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  'A conversation'
);
insert into public.ai_messages (id, conversation_id, user_id, role, content)
values (
  '32000000-0000-4000-8000-000000000001',
  '31000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  'user',
  'A private prompt'
);
insert into public.ai_usage (
  id, user_id, conversation_id, provider, model, operation,
  input_tokens, output_tokens, total_tokens, estimated_cost_usd
)
values (
  '33000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  '31000000-0000-4000-8000-000000000001',
  'deepseek',
  'deepseek-chat',
  'chat',
  10,
  20,
  30,
  0.00003000
);

select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

select is(
  (select count(*)::integer
   from public.ai_conversations
   where id = '31000000-0000-4000-8000-000000000001'),
  0,
  'User B cannot read User A conversations'
);
select throws_ok(
  $$insert into public.ai_conversations (id, user_id, title)
    values ('31000000-0000-4000-8000-000000000099',
            '30000000-0000-4000-8000-000000000001',
            'spoofed owner')$$,
  '42501',
  null,
  'User B cannot insert a conversation owned by User A'
);
with updated as (
  update public.ai_conversations
  set title = 'B changed A'
  where id = '31000000-0000-4000-8000-000000000001'
  returning id
)
select is(
  (select count(*)::integer from updated),
  0,
  'User B cannot update User A conversations'
);
with deleted as (
  delete from public.ai_conversations
  where id = '31000000-0000-4000-8000-000000000001'
  returning id
)
select is(
  (select count(*)::integer from deleted),
  0,
  'User B cannot delete User A conversations'
);
select is(
  (select count(*)::integer
   from public.ai_conversations
   where id = '31000000-0000-4000-8000-000000000001'),
  0,
  'User B cannot observe the final User A conversation state'
);

select is(
  (select count(*)::integer
   from public.ai_messages
   where id = '32000000-0000-4000-8000-000000000001'),
  0,
  'User B cannot read User A messages'
);
select throws_ok(
  $$insert into public.ai_messages (id, conversation_id, user_id, role, content)
    values ('32000000-0000-4000-8000-000000000099',
            '31000000-0000-4000-8000-000000000001',
            '30000000-0000-4000-8000-000000000002',
            'user',
            'attach to A')$$,
  '42501',
  null,
  'User B cannot attach a message to User A conversation'
);
select throws_ok(
  $$insert into public.ai_messages (id, conversation_id, user_id, role, content)
    values ('32000000-0000-4000-8000-000000000098',
            '31000000-0000-4000-8000-000000000001',
            '30000000-0000-4000-8000-000000000001',
            'user',
            'spoof A ownership')$$,
  '42501',
  null,
  'User B cannot spoof User A message ownership'
);
with updated as (
  update public.ai_messages
  set content = 'B changed A'
  where id = '32000000-0000-4000-8000-000000000001'
  returning id
)
select is(
  (select count(*)::integer from updated),
  0,
  'User B cannot update User A messages'
);
with deleted as (
  delete from public.ai_messages
  where id = '32000000-0000-4000-8000-000000000001'
  returning id
)
select is(
  (select count(*)::integer from deleted),
  0,
  'User B cannot delete User A messages'
);
select is(
  (select count(*)::integer
   from public.ai_messages
   where id = '32000000-0000-4000-8000-000000000001'),
  0,
  'User B cannot observe the final User A message state'
);

select is(
  (select count(*)::integer
   from public.ai_usage
   where id = '33000000-0000-4000-8000-000000000001'),
  0,
  'User B cannot read User A usage'
);
select throws_ok(
  $$insert into public.ai_usage (
      id, user_id, conversation_id, provider, model, operation
    )
    values (
      '33000000-0000-4000-8000-000000000099',
      '30000000-0000-4000-8000-000000000001',
      '31000000-0000-4000-8000-000000000001',
      'deepseek',
      'deepseek-chat',
      'spoof'
    )$$,
  '42501',
  null,
  'User B cannot insert usage owned by User A'
);
select throws_ok(
  $$insert into public.ai_usage (
      id, user_id, conversation_id, provider, model, operation
    )
    values (
      '33000000-0000-4000-8000-000000000098',
      '30000000-0000-4000-8000-000000000002',
      '31000000-0000-4000-8000-000000000001',
      'deepseek',
      'deepseek-chat',
      'indirect-spoof'
    )$$,
  '42501',
  null,
  'User B cannot attach usage to User A conversation'
);
select throws_ok(
  $$update public.ai_usage
    set operation = 'tampered'
    where id = '33000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'User B cannot update User A usage'
);
select throws_ok(
  $$delete from public.ai_usage
    where id = '33000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'User B cannot delete User A usage'
);
select is(
  (select count(*)::integer
   from public.ai_usage
   where id = '33000000-0000-4000-8000-000000000001'),
  0,
  'User B cannot observe the final User A usage state'
);

reset role;
select is(
  (select count(*)::integer
   from public.ai_conversations
   where id = '31000000-0000-4000-8000-000000000001'
     and user_id = '30000000-0000-4000-8000-000000000001'),
  1,
  'final database state preserves the User A conversation'
);
select is(
  (select count(*)::integer
   from public.ai_messages
   where id = '32000000-0000-4000-8000-000000000001'
     and conversation_id = '31000000-0000-4000-8000-000000000001'
     and user_id = '30000000-0000-4000-8000-000000000001'),
  1,
  'final database state preserves the User A message'
);
select is(
  (select count(*)::integer
   from public.ai_usage
   where id = '33000000-0000-4000-8000-000000000001'
     and user_id = '30000000-0000-4000-8000-000000000001'
     and conversation_id = '31000000-0000-4000-8000-000000000001'),
  1,
  'final database state preserves the User A usage record'
);

select * from finish();
rollback;
