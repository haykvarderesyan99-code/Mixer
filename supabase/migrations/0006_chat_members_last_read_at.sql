-- =============
-- Mixer — additive repair: chat_members.last_read_at for existing deployments
--
-- 0002 created `chat_members.last_read_at` only inside CREATE TABLE IF NOT
-- EXISTS. Projects whose chat_members table predates that migration (as the
-- deployed project does) never received the column, which breaks the direct
-- message list query (`useChats` selects last_read_at).
--
-- Idempotent and additive: does not modify or delete existing rows.
-- Apply AFTER 0002 and 0003, together with 0005 (which replaces the privacy
-- RPC). See docs/SUPABASE_SCHEMA_DRIFT.md for the full ordered apply plan.
-- =============

alter table public.chat_members
  add column if not exists last_read_at timestamptz;
