# Hyperversa — Database Architecture Map

**Updated:** 2026-12-29
**Evidence:** live inspection of `backend/data/database.sqlite` (SQLite) and `supabase/migrations/*.sql` (PostgreSQL). No remote database was accessed or modified.

## 1. Two persistence systems

| System | Location | Role | Canonical for |
|---|---|---|---|
| **Supabase PostgreSQL** | `supabase/migrations/0001`–`0007` | Auth identity, profiles, chats, messages, AI conversations, storage metadata | `auth.users.id` UUID identity; `profiles`, `chats`, `chat_members`, `messages` |
| **SQLite (Sequelize)** | `backend/data/database.sqlite` | Legacy social graph, posts, comments, reactions, notifications, academy progress, AI conversations | Legacy numeric `Users.id` and all dependent social tables |

**Identity bridge:** `Users.supabase_id` (unique, nullable) maps the canonical Supabase UUID to the legacy numeric `Users.id`. The legacy integer is never a credential.

## 2. SQLite schema (actual, verified)

| Table | Key columns | Indexes present |
|---|---|---|
| `Users` | id, username (unique), password, isAccountPrivate, supabase_id (unique), deletedAt | `users_supabase_id_idx` |
| `Follows` | id, from, to, approved | `follows_from_to_idx`, `follows_to_approved_idx` *(added this milestone)* |
| `Blocks` | id, blockerId, blockedId | `blocks_blocker_blocked_unique`, `blocks_blocked_idx` |
| `Posts` | id, authorId, title, description, postImage, postImageUrl, tags, location | `posts_author_created_idx` *(added this milestone)* |
| `PostReactions` | id, postId, userId | `post_reactions_post_user_idx` *(added this milestone)* |
| `Comments` | id, postId, userId, text, parentCommentId | `comments_post_idx` *(added this milestone)* |
| `CommentReactions` | id, userId, commentId | — |
| `SavedPosts` | id, userId, postId | `saved_posts_user_post_unique`, `saved_posts_user_created_idx` |
| `Chats` | id | — |
| `Members` | id, chatId, userId, lastReadAt | `members_chat_user_idx` *(added this milestone)* |
| `Messages` | id, chatId, userId, text, deletedAt | `messages_chat_created_idx` *(added this milestone)* |
| `Notifications` | id, userId, actorId, type, entityType, entityId, readAt | `notifications_user_read_idx`, `notifications_user_created_idx` |
| `AIConversations` | id, userId (UUID), title, mode, model, provider | `ai_conversations_user_created_idx` |
| `AIConversationMessages` | id, conversationId, role, content, tokenCount | `ai_messages_conversation_created_idx` |
| `LessonProgresses` | id, userId, lessonId, progress, completed | `lesson_progress_user_lesson_unique`, `lesson_progress_user_idx` |

**Row counts at inspection:** Users 12, Posts 0, Follows 0, Messages 0, Members 0, Comments 0.

## 3. Supabase migrations (repository state)

Status describes the LOCAL file only. Remote application of every row is **UNVERIFIED**
(see `docs/SUPABASE_SCHEMA_DRIFT.md`, which probes 0002/0003/0005 objects only).

| Migration | Purpose | Local file | Git | Status |
|---|---|---|---|---|
| `0001_foundation.sql` | profiles, trigger, RLS, storage buckets | present | tracked | EXISTING |
| `0002_messages_realtime.sql` | chats, chat_members, messages, realtime publication | present | tracked | EXISTING |
| `0003_chat_authorization.sql` | direct-chat RPC + authorization policies | present | tracked | EXISTING |
| `0004_ai_conversations.sql` | AI conversation tables + RLS | present | tracked | **DEFERRED** (SQLite is canonical for AI) |
| `0005_profile_privacy.sql` | private-profile isolation, privacy RPC | present | tracked | EXISTING |
| `0006_chat_members_last_read_at.sql` | additive `last_read_at` repair | present | untracked | EXISTING (local) |
| `0007_media_cross_user_sign.sql` | cross-user media signing | present | untracked | **REJECTED** — never apply |
| `0008_group_chats.sql` | `chats.name`, first `create_group_chat` | present | untracked, never committed | PARTIALLY IMPLEMENTED — superseded by 0009 |
| `0009_group_chat_hardening.sql` | hardened group creation (2-arg RPC, `group_idempotency_key`) | present | untracked, never committed | **CANDIDATE — not approved for apply**; privacy uses stale `profiles.is_private`; no block check |
| `0010_group_chat_trusted_creation.sql` | service-role-only trusted RPC (`idempotency_key`) | present | untracked, never committed | **CANDIDATE — not approved**; conflicts with 0009 (see `HYPERVERSA_MIGRATION_STATUS.md` §3); its revoke does not remove the 0009 client grant |

Pending decision: a single group-creation model (Model A, trusted backend only,
recommended) must be chosen and 0009/0010 reconciled before either is applied.

## 4. Migration mechanism

- `backend/index.js` runs `sequelize.sync()` (no `force`) then applies additive, idempotent SQLite migrations:
  - `applySavedPostsMigration`
  - `applyPostImageUrlMigration`
  - `applyFeedIndexMigration` *(wired into startup this milestone)*
  - `applyQueryIndexMigration` *(new this milestone)*
- A migration failure aborts startup (fail-closed).
- No migration ledger table exists; idempotency is enforced by `IF NOT EXISTS` / `PRAGMA table_info` checks.

## 5. Canonical source of truth per domain

| Domain | Canonical store |
|---|---|
| Authentication identity | Supabase Auth (`auth.users.id`) |
| Profiles (public) | Supabase `profiles` |
| Direct messages | Supabase `chats` / `chat_members` / `messages` |
| Posts, comments, reactions, follows, blocks, saved posts | SQLite (Sequelize) |
| Notifications | SQLite |
| Academy progress | SQLite |
| AI conversations | SQLite (`AIConversations`, `AIConversationMessages`) |
| Media objects | Supabase Storage (paths stored in SQLite `Posts.postImage`) |
