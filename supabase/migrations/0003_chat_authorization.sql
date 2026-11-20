-- ============================================================================
-- Mixer — Phase 1 foundation: enforce chat membership and controlled creation.
-- Additive and idempotent. Existing chat rows are not reclassified or deleted.
-- ============================================================================

alter table public.chats
  add column if not exists direct_participant_low uuid,
  add column if not exists direct_participant_high uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.chats'::regclass
      and conname = 'chats_direct_participants_pair_check'
  ) then
    alter table public.chats
      add constraint chats_direct_participants_pair_check
      check (
        (direct_participant_low is null and direct_participant_high is null)
        or (
          direct_participant_low is not null
          and direct_participant_high is not null
          and direct_participant_low < direct_participant_high
        )
      );
  end if;
end;
$$;

create unique index if not exists chats_unique_direct_participants_idx
  on public.chats (direct_participant_low, direct_participant_high)
  where direct_participant_low is not null and direct_participant_high is not null;

create or replace function public.is_chat_member(target_chat_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select exists (
    select 1
    from public.chat_members cm
    where cm.chat_id = target_chat_id
      and cm.user_id = auth.uid()
  );
$$;

revoke all on function public.is_chat_member(uuid) from public, anon;
grant execute on function public.is_chat_member(uuid) to authenticated;

create or replace function public.create_direct_chat(partner_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  current_user_id uuid := auth.uid();
  participant_low uuid;
  participant_high uuid;
  direct_chat_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;

  if partner_user_id is null or partner_user_id = current_user_id then
    raise exception 'A different chat participant is required.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = current_user_id
  ) or not exists (
    select 1 from public.profiles p where p.id = partner_user_id
  ) then
    raise exception 'Chat participant was not found.' using errcode = '23503';
  end if;

  participant_low := least(current_user_id, partner_user_id);
  participant_high := greatest(current_user_id, partner_user_id);

  insert into public.chats (
    created_by,
    direct_participant_low,
    direct_participant_high
  )
  values (current_user_id, participant_low, participant_high)
  on conflict (direct_participant_low, direct_participant_high)
    where direct_participant_low is not null and direct_participant_high is not null
    do nothing
  returning id into direct_chat_id;

  if direct_chat_id is null then
    select c.id into direct_chat_id
    from public.chats c
    where c.direct_participant_low = participant_low
      and c.direct_participant_high = participant_high;
  end if;

  if direct_chat_id is null then
    raise exception 'Direct chat could not be created.' using errcode = '40001';
  end if;

  insert into public.chat_members (chat_id, user_id)
  values (direct_chat_id, current_user_id), (direct_chat_id, partner_user_id)
  on conflict (chat_id, user_id) do nothing;

  return direct_chat_id;
end;
$$;

revoke all on function public.create_direct_chat(uuid) from public, anon;
grant execute on function public.create_direct_chat(uuid) to authenticated;

drop policy if exists "chats_select_member" on public.chats;
create policy "chats_select_member"
  on public.chats for select
  to authenticated
  using (public.is_chat_member(id));

drop policy if exists "chats_insert_authenticated" on public.chats;
drop policy if exists "chat_members_select_own" on public.chat_members;
drop policy if exists "chat_members_select_member" on public.chat_members;
create policy "chat_members_select_member"
  on public.chat_members for select
  to authenticated
  using (public.is_chat_member(chat_id));

drop policy if exists "chat_members_insert_own" on public.chat_members;
drop policy if exists "chat_members_update_own" on public.chat_members;
drop policy if exists "chat_members_update_own_read_marker" on public.chat_members;
create policy "chat_members_update_own_read_marker"
  on public.chat_members for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and public.is_chat_member(chat_id));

drop policy if exists "messages_select_member" on public.messages;
create policy "messages_select_member"
  on public.messages for select
  to authenticated
  using (public.is_chat_member(chat_id));

drop policy if exists "messages_insert_member" on public.messages;
create policy "messages_insert_member"
  on public.messages for insert
  to authenticated
  with check (sender_id = auth.uid() and public.is_chat_member(chat_id));

drop policy if exists "messages_update_own" on public.messages;
drop policy if exists "messages_delete_own" on public.messages;

revoke all on public.chats, public.chat_members, public.messages from public, anon, authenticated;
grant select on public.chats, public.chat_members, public.messages to authenticated;
grant update (last_read_at) on public.chat_members to authenticated;
grant insert on public.messages to authenticated;

drop policy if exists "media_select_authenticated" on storage.objects;
drop policy if exists "media_select_own" on storage.objects;
create policy "media_select_own"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

update storage.buckets
set file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
where id = 'media';

update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
where id = 'avatars';
