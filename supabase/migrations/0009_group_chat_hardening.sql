-- ============================================================================
-- Mixer — Group chat hardening (CANDIDATE — NOT APPROVED FOR APPLY / NOT ENABLED)
-- Idempotent creation and fail-closed privacy, drafted after 0008.
--
-- STATUS: do not apply or enable yet. The idempotency and uniqueness fixes
-- below are sound, but the privacy decision is not safe yet: the application
-- never writes public.profiles.is_private (the canonical flag is backend
-- SQLite Users.isAccountPrivate, per HYPERVERSA_SOCIAL_GRAPH_RECONCILIATION.md
-- §1–§2), so a Supabase RPC reading that column cannot distinguish a private
-- account from a stale public row. Block enforcement is likewise absent.
-- Enable this only after a backend authorization route or a trusted, synced
-- social/privacy source exists. The frontend currently shows a pending state.
--
-- Supersedes the defective draft of this file:
--   * It does NOT rely on Supabase `follow`/`block` rows. The canonical social
--     graph lives in the backend SQLite database, and the Supabase tables were
--     empty and unsynchronized. Reading them would reject legitimate private
--     followers (false negative) and admit blocked users (false positive).
--   * It does NOT use a global member-set signature. That blocked multiple
--     legitimate groups with the same members and made concurrency handling
--     incomplete. Instead, creation is idempotent per creator and client key.
--   * Private profiles are rejected (fail closed on the available column)
--     until a trusted Supabase social-graph mirror exists. This matches
--     create_direct_chat in 0005, which also does not consult follow rows.
--
-- Does not modify or delete existing chat rows. Does not add a chat `name`
-- (named group chats remain deferred); the `name` column from 0008 is kept.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. Remove the superseded one-argument function before touching the schema
--    it was written against. Keeps re-runs clean and avoids leaving a
--    signature that no longer matches the client contract.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.create_group_chat(uuid[])') is not null then
    execute $policy$
      drop function if exists public.create_group_chat(uuid[]);
    $policy$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Idempotency key per creator. A global member-set uniqueness constraint
--    is intentionally not used: the same members may legitimately have more
--    than one group (different name/purpose/context).
-- ---------------------------------------------------------------------------
alter table public.chats add column if not exists group_idempotency_key text;

-- The superseded signature column/index from the defective draft must not
-- constrain creation. 0009 was never deployed in that state; this keeps the
-- migration idempotent if it is re-run after a partial application.
drop index if exists public.chats_group_signature_unique_idx;
alter table public.chats drop column if exists group_signature;

create unique index if not exists chats_group_idempotency_unique_idx
  on public.chats (created_by, group_idempotency_key)
  where group_idempotency_key is not null;

-- ---------------------------------------------------------------------------
-- 2. Replace create_group_chat with a hardened, idempotent version.
--    Signature: (member_ids uuid[], idempotency_key text).
-- ---------------------------------------------------------------------------
create or replace function public.create_group_chat(
  member_ids uuid[],
  idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  current_user_id uuid := auth.uid();
  normalized_members uuid[];
  group_chat_id uuid;
  member_id uuid;
  member_count int;
  existing_member_count int;
begin
  if current_user_id is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;

  if idempotency_key is null or btrim(idempotency_key) = '' then
    raise exception 'An idempotency key is required.' using errcode = '22023';
  end if;

  if member_ids is null or cardinality(member_ids) < 2 then
    raise exception 'A group needs at least two members.' using errcode = '22023';
  end if;

  -- Deduplicate while preserving a stable order for comparisons.
  select array_agg(distinct member order by member)
    into normalized_members
  from unnest(member_ids) as member;

  if not exists (
    select 1 from unnest(normalized_members) as member where member = current_user_id
  ) then
    raise exception 'You must be a member of the group.' using errcode = '22023';
  end if;

  member_count := coalesce(cardinality(normalized_members), 0);
  if member_count < 2 then
    raise exception 'A group needs at least two distinct members.' using errcode = '22023';
  end if;

  -- Fail closed if the caller's profile row has not been provisioned.
  if not exists (
    select 1 from public.profiles p where p.id = current_user_id
  ) then
    raise exception 'Your profile was not found.' using errcode = '23503';
  end if;

  -- Validate every other participant. Missing and private profiles share one
  -- error to avoid identifier enumeration. No follow rows are consulted:
  -- the canonical follow graph is not mirrored to Supabase, so an empty table
  -- would incorrectly reject approved followers. Private participants are
  -- rejected on profiles.is_private, but that column is a stale copy of the
  -- SQLite flag and is not authoritative (see file header) — this is exactly
  -- why the migration is a candidate and not approved for apply.
  for member_id in
    select member from unnest(normalized_members) as member where member <> current_user_id
  loop
    if not exists (
      select 1 from public.profiles p
      where p.id = member_id
        and coalesce(p.is_private, false) = false
    ) then
      raise exception 'Group participant is not available.' using errcode = '42501';
    end if;
  end loop;

  -- Create once per (creator, idempotency key). Concurrent callers with the
  -- same key serialize on the unique index and then re-select the winner.
  insert into public.chats (created_by, group_idempotency_key)
  values (current_user_id, idempotency_key)
  on conflict (created_by, group_idempotency_key)
    where group_idempotency_key is not null
    do nothing
  returning id into group_chat_id;

  if group_chat_id is not null then
    insert into public.chat_members (chat_id, user_id)
    select group_chat_id, member from unnest(normalized_members) as member
    on conflict (chat_id, user_id) do nothing;

    return group_chat_id;
  end if;

  -- Conflict: the key already exists for this creator. Re-select and verify it
  -- is the same member set before returning it.
  select c.id into group_chat_id
  from public.chats c
  where c.created_by = current_user_id
    and c.group_idempotency_key = idempotency_key;

  if group_chat_id is null then
    raise exception 'Group chat could not be created.' using errcode = '40001';
  end if;

  select count(*)::int into existing_member_count
  from public.chat_members cm
  where cm.chat_id = group_chat_id;

  if existing_member_count <> member_count
    or not exists (
      select 1
      from unnest(normalized_members) as member
      where not exists (
        select 1 from public.chat_members cm
        where cm.chat_id = group_chat_id and cm.user_id = member
      )
    ) then
    raise exception 'This idempotency key was already used with different members.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.chat_members cm
    where cm.chat_id = group_chat_id and cm.user_id = current_user_id
  ) then
    raise exception 'Chat access is not authorized.' using errcode = '42501';
  end if;

  return group_chat_id;
end;
$$;

revoke all on function public.create_group_chat(uuid[], text) from public, anon;
grant execute on function public.create_group_chat(uuid[], text) to authenticated;