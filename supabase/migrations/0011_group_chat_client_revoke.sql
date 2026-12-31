-- =============
-- Mixer — Group chat: close the client-callable creation path (CANDIDATE —
-- NOT APPROVED FOR APPLY; apply only after owner review, never automatically).
--
-- Corrects conflict C3 in HYPERVERSA_MIGRATION_STATUS.md. 0010 revokes
-- `create_group_chat(uuid[])`, a one-argument signature that 0009 has already
-- replaced with `create_group_chat(uuid[], text)`. As written, 0010 therefore
-- leaves the browser-callable `authenticated` grant on the 2-argument function
-- in place. That path reads neither SQLite privacy nor block state, so it must
-- not stay executable by clients.
--
-- This migration is additive and idempotent:
--   * It does not drop the function, its body, or any chat/member/message row.
--   * It only removes EXECUTE privileges from the browser roles.
--   * It does not touch 0008, 0009 or 0010 files (those may already be applied).
--
-- Verified locally (PostgreSQL 17 via PGlite, scratch harness, not Supabase):
-- see HYPERVERSA_MIGRATION_STATUS.md §6.
-- =============

do $$
begin
  if to_regprocedure('public.create_group_chat(uuid[], text)') is not null then
    revoke all on function public.create_group_chat(uuid[], text)
      from public, anon, authenticated;
  end if;

  if to_regprocedure('public.create_group_chat(uuid[])') is not null then
    revoke all on function public.create_group_chat(uuid[])
      from public, anon, authenticated;
  end if;
end;
$$;

-- Ensure the trusted backend path stays available to the trusted role only.
do $$
begin
  if to_regprocedure('public.create_group_chat_trusted(uuid, uuid[], text, text)') is not null then
    revoke all on function public.create_group_chat_trusted(uuid, uuid[], text, text)
      from public, anon, authenticated;
    grant execute on function public.create_group_chat_trusted(uuid, uuid[], text, text)
      to service_role;
  end if;
end;
$$;
