-- ============================================================================
-- Mixer — Phase 1 foundation: group chat creation RPC.
-- Additive and idempotent. Creates a new group chat with the specified members
-- and enforces private-profile restrictions (private accounts must be followed
-- by the requester). The chat_members row set is the single source of truth;
-- RLS on chats/chat_members/messages already restricts access to members.
-- ============================================================================

alter table public.chats
  add column if not exists name text;

do $$
begin
  if to_regprocedure('public.create_group_chat(uuid[])') is null then
    execute $policy$
      create or replace function public.create_group_chat(member_ids uuid[])
      returns uuid
      language plpgsql
      security definer
      set search_path = ''
      set row_security = off
      as $$
      declare
        current_user_id uuid := auth.uid();
        group_chat_id uuid;
        loop_member_id uuid;
        member uuid;
      begin
        if current_user_id is null then
          raise exception 'Authentication is required.' using errcode = '28000';
        end if;

        if member_ids is null or cardinality(member_ids) < 2 then
          raise exception 'A group needs at least two members.' using errcode = '22023';
        end if;

        -- The requester must be included.
        if not exists (
          select 1 from unnest(member_ids) as member
          where member = current_user_id
        ) then
          raise exception 'You must be a member of the group.' using errcode = '22023';
        end if;

        -- Every other participant must exist and be publicly visible (or the
        -- requester follows them if private). Fail closed on missing/private.
        for loop_member_id in
          select distinct member
          from unnest(member_ids) as member
          where member <> current_user_id
        loop
          if not exists (
            select 1 from public.profiles p where p.id = loop_member_id
          ) then
            raise exception 'Group participant was not found.' using errcode = '23503';
          end if;

          -- Private profiles are only available to the requester when the
          -- requester has an approved follow relationship.
          if not exists (
            select 1 from public.profiles p
            where p.id = loop_member_id
              and coalesce(p.is_private, false) = false
          ) and not exists (
            select 1 from public.follow f
            where f.from = current_user_id
              and f.to = loop_member_id
              and f.approved = true
          ) then
            raise exception 'Group participant is not available.' using errcode = '42501';
          end if;
        end loop;

        insert into public.chats (created_by)
        values (current_user_id)
        returning id into group_chat_id;

        insert into public.chat_members (chat_id, user_id)
        select group_chat_id, member from unnest(member_ids) as member
        on conflict (chat_id, user_id) do nothing;

        return group_chat_id;
      end;
      $$;
    $policy$;
  end if;
end;
$$;

revoke all on function public.create_group_chat(uuid[]) from public, anon;
grant execute on function public.create_group_chat(uuid[]) to authenticated;
