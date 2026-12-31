-- =============
-- Mixer — Group chat trusted creation (additive, idempotent).
--
-- Applies AFTER 0003 (chat membership/RLS) and 0005 (privacy). It supersedes the
-- draft group RPC shipped in 0008/0009 without rewriting those files. Those
-- files are untracked drafts and are not applied remotely (UNVERIFIED).
--
-- Decisions (see HYPERVERSA_DATABASE_ARCHITECTURE.md / social graph reconciliation):
--   * SQLite is canonical for follows, follow approvals, blocks and identity.
--     This migration does NOT read public.follow or public.block. Authorization
--     of participants is performed by the trusted backend before this RPC runs.
--   * The RPC is executable only by service_role (trusted backend). It is revoked
--     from `anon` and `authenticated`, so a browser client cannot create a group
--     with an arbitrary creator or member list.
--   * Idempotency is scoped to the creator: (created_by, idempotency_key). A
--     global uniqueness rule on the member set is NOT used, so multiple legitimate
--     groups with identical participants can coexist.
--   * Creation is atomic: chat row and every member row are written in one call.
--   * No existing chats, chat_members or messages rows are modified or deleted.
-- =============

-- 1. Metadata and idempotency columns (additive, nullable for existing rows).
alter table public.chats
  add column if not exists name text,
  add column if not exists kind text,
  add column if not exists idempotency_key text;

-- Constrain kind for new rows without rewriting existing ones (NOT VALID skips
-- scanning existing rows; NULL is allowed so legacy direct chats stay valid).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.chats'::regclass and conname = 'chats_kind_check'
  ) then
    alter table public.chats
      add constraint chats_kind_check
      check (kind is null or kind in ('direct', 'group'))
      not valid;
  end if;
end;
$$;

-- Creator-scoped idempotency: the same creator and key always resolve to the same
-- chat; different creators, or different keys, are independent. Partial, so legacy
-- rows (NULL key) are unaffected.
create unique index if not exists chats_creator_idempotency_key_uidx
  on public.chats (created_by, idempotency_key)
  where idempotency_key is not null;

-- Index supporting membership lookups by user (used by RLS and listing).
create index if not exists chat_members_user_idx
  on public.chat_members (user_id);

-- 2. Remove the global member-set uniqueness from the 0009 draft, if it exists.
--    Dropping a SIGNATURE INDEX is not a data deletion: no chat or member rows are
--    removed. group_signature values, if any, are retained as plain data.
drop index if exists public.chats_group_signature_unique_idx;

-- 3. Trusted atomic creation RPC.
--    Inputs are supplied by the trusted backend AFTER it has validated:
--      - the requester's identity (Supabase UUID resolved from a verified JWT),
--      - every participant against SQLite (existence, approved follow or public,
--        no block in either direction, not suspended/deleted).
--    The function still enforces structural invariants that do not depend on any
--    social graph: non-empty set, no duplicate-only input, creator included.
create or replace function public.create_group_chat_trusted(
  p_creator_id uuid,
  p_member_ids uuid[],
  p_idempotency_key text,
  p_name text default null
)
returns table (chat_id uuid, created boolean, member_count int)
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_distinct uuid[];
  v_chat_id uuid;
  v_existing uuid;
  v_existing_member_count int;
  v_member_count int;
begin
  if p_creator_id is null then
    raise exception 'Creator is required.' using errcode = '22023';
  end if;

  if p_idempotency_key is null or length(p_idempotency_key) < 8 or length(p_idempotency_key) > 128 then
    raise exception 'Idempotency key must be 8 to 128 characters.' using errcode = '22023';
  end if;

  if p_name is not null and length(btrim(p_name)) > 80 then
    raise exception 'Group name must be 80 characters or fewer.' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct m), '{}'::uuid[])
    into v_distinct
  from unnest(coalesce(p_member_ids, '{}'::uuid[])) as m
  where m is not null;

  if cardinality(v_distinct) < 2 then
    raise exception 'A group needs at least two distinct members.' using errcode = '22023';
  end if;

  if not (p_creator_id = any (v_distinct)) then
    raise exception 'The creator must be a member of the group.' using errcode = '22023';
  end if;

  -- Idempotent replay: same creator + same key returns the original chat, but
  -- only for the same member set and only while the creator is still a member.
  select c.id into v_existing
  from public.chats c
  where c.created_by = p_creator_id
    and c.idempotency_key = p_idempotency_key
  limit 1;

  if v_existing is not null then
    select count(*)::int into v_existing_member_count
    from public.chat_members cm
    where cm.chat_id = v_existing;

    if v_existing_member_count <> cardinality(v_distinct)
      or not exists (
        select 1
        from unnest(v_distinct) as m
        where not exists (
          select 1 from public.chat_members cm
          where cm.chat_id = v_existing and cm.user_id = m
        )
      ) then
      raise exception 'Idempotency key already used with different members.' using errcode = '22023';
    end if;

    if not exists (
      select 1 from public.chat_members cm
      where cm.chat_id = v_existing and cm.user_id = p_creator_id
    ) then
      raise exception 'Chat access is not authorized.' using errcode = '42501';
    end if;

    return query select v_existing, false, v_existing_member_count;
    return;
  end if;

  -- The backend has already authorized participants against SQLite. This check
  -- is defense in depth for the service-role path and converts a missing
  -- Supabase profile into a structural 400 instead of an FK violation/503.
  if exists (
    select 1
    from unnest(v_distinct) as m
    where not exists (select 1 from public.profiles p where p.id = m)
  ) then
    raise exception 'Group participant is not available.' using errcode = '22023';
  end if;

  insert into public.chats (created_by, kind, name, idempotency_key)
  values (p_creator_id, 'group', nullif(btrim(p_name), ''), p_idempotency_key)
  returning id into v_chat_id;

  insert into public.chat_members (chat_id, user_id)
  select v_chat_id, m from unnest(v_distinct) as m
  on conflict (chat_id, user_id) do nothing;

  select count(*)::int into v_member_count
  from public.chat_members cm
  where cm.chat_id = v_chat_id;

  return query select v_chat_id, true, v_member_count;
end;
$$;

-- 4. Least privilege: only the trusted backend role may execute creation.
revoke all on function public.create_group_chat_trusted(uuid, uuid[], text, text)
  from public, anon, authenticated;
grant execute on function public.create_group_chat_trusted(uuid, uuid[], text, text)
  to service_role;

-- 5. Revoke the client-callable draft RPC from 0008/0009 so browsers can no longer
--    create groups through it. The function body is left in place (not dropped) so
--    history and any existing references are not broken; execution is removed.
do $$
begin
  if to_regprocedure('public.create_group_chat(uuid[])') is not null then
    revoke all on function public.create_group_chat(uuid[]) from public, anon, authenticated;
  end if;
end;
$$;
