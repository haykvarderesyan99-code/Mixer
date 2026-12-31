-- =============
-- Mixer — Messaging aggregate: per-chat unread counts (CANDIDATE — NOT
-- APPROVED FOR APPLY; apply only after owner review, never automatically).
--
-- A plain view with a native COUNT, not a custom SQL function, because the
-- logic is straightforward reporting. `security_invoker = true` makes the view
-- evaluate RLS as the calling user, so it can only count:
--   * chats the caller is a member of (chat_members RLS via is_chat_member), and
--   * messages the caller is allowed to read (messages RLS via is_chat_member).
-- It never exposes another member's read marker, and it does not grant access
-- to any chat the caller cannot already read.
--
-- Unread definition: messages in a chat, not sent by the caller, not
-- soft-deleted, created after the caller's own last_read_at (NULL = all unread).
--
-- Depends on: 0002 (messages, chat_members), 0003 (is_chat_member RLS),
-- 0006 (chat_members.last_read_at). Not dependent on group creation.
-- =============

create or replace view public.chat_unread_counts
with (security_invoker = true)
as
select
  cm.chat_id,
  count(m.id)::int as unread_count
from public.chat_members cm
left join public.messages m
  on m.chat_id = cm.chat_id
 and m.sender_id <> cm.user_id
 and m.deleted_at is null
 and (cm.last_read_at is null or m.created_at > cm.last_read_at)
where cm.user_id = auth.uid()
group by cm.chat_id;

revoke all on public.chat_unread_counts from public, anon;
grant select on public.chat_unread_counts to authenticated;
