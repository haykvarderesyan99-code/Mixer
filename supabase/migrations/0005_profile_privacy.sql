-- Add explicit profile visibility and restrict profile-row reads.
-- Additive and repeatable. Existing profiles remain public unless opted private.

alter table public.profiles
  add column if not exists is_private boolean not null default false;

drop policy if exists "profiles_select_authenticated" on public.profiles;
drop policy if exists "profiles_select_visible" on public.profiles;

create policy "profiles_select_visible"
  on public.profiles for select
  to authenticated
  using (
    id = auth.uid()
    or coalesce(is_private, false) = false
  );

revoke all on public.profiles from public, anon;
grant select on public.profiles to authenticated;

-- A SECURITY DEFINER RPC must preserve profile visibility checks itself. Existing
-- members can reopen their conversation, but a known private profile ID cannot
-- be used to discover or create a new conversation. Do not silently recreate a
-- membership that was explicitly removed by an administrator.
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
  ) then
    raise exception 'Chat participant was not found.' using errcode = '23503';
  end if;

  participant_low := least(current_user_id, partner_user_id);
  participant_high := greatest(current_user_id, partner_user_id);

  select c.id into direct_chat_id
  from public.chats c
  where c.direct_participant_low = participant_low
    and c.direct_participant_high = participant_high;

  if direct_chat_id is not null then
    if not exists (
      select 1 from public.chat_members cm
      where cm.chat_id = direct_chat_id and cm.user_id = current_user_id
    ) then
      raise exception 'Chat access is not authorized.' using errcode = '42501';
    end if;
    return direct_chat_id;
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = partner_user_id and coalesce(p.is_private, false) = false
  ) then
    -- Use the same response for missing and private profiles so the RPC does
    -- not become an identifier-enumeration endpoint.
    raise exception 'Chat participant is not available.' using errcode = '42501';
  end if;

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
    return direct_chat_id;
  end if;

  insert into public.chat_members (chat_id, user_id)
  values (direct_chat_id, current_user_id), (direct_chat_id, partner_user_id)
  on conflict (chat_id, user_id) do nothing;

  return direct_chat_id;
end;
$$;

revoke all on function public.create_direct_chat(uuid) from public, anon;
grant execute on function public.create_direct_chat(uuid) to authenticated;
