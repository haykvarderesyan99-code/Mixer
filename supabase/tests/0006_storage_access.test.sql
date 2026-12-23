begin;

select plan(10);

insert into storage.objects (id, bucket_id, name, owner_id, metadata, version)
values
  ('41000000-0000-4000-8000-000000000001', 'avatars', '40000000-0000-4000-8000-000000000001/avatar.png', '40000000-0000-4000-8000-000000000001', '{}'::jsonb, 'test-avatar-a'),
  ('41000000-0000-4000-8000-000000000002', 'avatars', '40000000-0000-4000-8000-000000000002/avatar.png', '40000000-0000-4000-8000-000000000002', '{}'::jsonb, 'test-avatar-b'),
  ('41000000-0000-4000-8000-000000000003', 'media', '40000000-0000-4000-8000-000000000001/chat-file.png', '40000000-0000-4000-8000-000000000001', '{}'::jsonb, 'test-media-a'),
  ('41000000-0000-4000-8000-000000000004', 'media', '40000000-0000-4000-8000-000000000002/chat-file.png', '40000000-0000-4000-8000-000000000002', '{}'::jsonb, 'test-media-b');

set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"40000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select is(
  (select count(*)::integer from storage.objects where id = '41000000-0000-4000-8000-000000000001'),
  1,
  'avatar owner can read their object'
);
select is(
  (select count(*)::integer from storage.objects where id = '41000000-0000-4000-8000-000000000002'),
  0,
  'avatar owner cannot read another user object'
);
select is(
  (select count(*)::integer from storage.objects where id = '41000000-0000-4000-8000-000000000003'),
  1,
  'media owner can read their object'
);
select is(
  (select count(*)::integer from storage.objects where id = '41000000-0000-4000-8000-000000000004'),
  0,
  'media owner cannot read another user object'
);

select lives_ok(
  $$insert into storage.objects (bucket_id, name, owner_id, metadata, version)
    values ('avatars', '40000000-0000-4000-8000-000000000001/new-avatar.png',
            '40000000-0000-4000-8000-000000000001', '{}'::jsonb, 'test-avatar-new')$$,
  'user can upload an avatar under their own path'
);
select throws_ok(
  $$insert into storage.objects (bucket_id, name, owner_id, metadata, version)
    values ('avatars', '40000000-0000-4000-8000-000000000002/forged-avatar.png',
            '40000000-0000-4000-8000-000000000002', '{}'::jsonb, 'test-avatar-forged')$$,
  '42501', null,
  'user cannot upload an avatar under another user path'
);
select lives_ok(
  $$insert into storage.objects (bucket_id, name, owner_id, metadata, version)
    values ('media', '40000000-0000-4000-8000-000000000001/new-media.png',
            '40000000-0000-4000-8000-000000000001', '{}'::jsonb, 'test-media-new')$$,
  'user can upload media under their own path'
);
select throws_ok(
  $$insert into storage.objects (bucket_id, name, owner_id, metadata, version)
    values ('media', '40000000-0000-4000-8000-000000000002/forged-media.png',
            '40000000-0000-4000-8000-000000000002', '{}'::jsonb, 'test-media-forged')$$,
  '42501', null,
  'user cannot upload media under another user path'
);
with updated as (
  update storage.objects
  set metadata = '{"updated":true}'::jsonb
  where id = '41000000-0000-4000-8000-000000000001'
  returning id
)
select is((select count(*)::integer from updated), 1, 'user can update their own avatar object');
with updated as (
  update storage.objects
  set metadata = '{"updated":true}'::jsonb
  where id = '41000000-0000-4000-8000-000000000002'
  returning id
)
select is((select count(*)::integer from updated), 0, 'user cannot update another user avatar object');
select * from finish();
rollback;
