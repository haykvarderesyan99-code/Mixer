# Mixer — Supabase Migration Apply Guide (owner action)

**Status:** prepared, NOT executed. No remote SQL has been applied from this
repository. Deployed migration history and live schema state are **unknown**
until the owner inspects them (queries below).

This guide covers only the **approved** foundation chain. It does not authorize
deferred, rejected or candidate migrations.

## 1. Verified application order

```
0001_foundation.sql
0002_messages_realtime.sql
0006_chat_members_last_read_at.sql
0003_chat_authorization.sql
0005_profile_privacy.sql
```

This differs from the earlier candidate order (`0001 → 0002 → 0003 → 0005 →
0006`). **`0006` must run before `0003`.**

Why (verified by reading the SQL):

| Dependency | Evidence | Consequence if violated |
|---|---|---|
| `0002` needs `0001` | `0002` creates `chats`/`chat_members`/`messages` with `references public.profiles(id)` and alters `public.profiles` | Fails if `profiles` does not exist |
| `0006` needs `0002` | `0006` is `alter table public.chat_members add column if not exists last_read_at timestamptz` | Fails if `chat_members` does not exist |
| `0006` must precede `0003` | `0003` line `grant update (last_read_at) on public.chat_members to authenticated;` | On a project whose `chat_members` table predates `0002` (it then never received `last_read_at`, because `0002` only declares it inside `CREATE TABLE IF NOT EXISTS`), `0003` fails with `column "last_read_at" of relation "chat_members" does not exist` |
| `0003` needs `0002` | `0003` adds `chats.direct_participant_low/high`, policies on `chats`/`chat_members`/`messages`, and `is_chat_member(uuid)` | Fails if the tables/functions' base tables are missing |
| `0005` needs `0003` | `0005` replaces `public.create_direct_chat(uuid)` using `chats.direct_participant_low/high` and replaces the `chats`/`profiles` policies created by `0003` | Fails if `0003` columns are missing |
| `0005` needs `0001` | `0005` alters `public.profiles` and recreates `profiles_select_visible` (replacing `0001`'s `profiles_select_authenticated`) | Fails if `profiles` does not exist |

On a **fresh** project `0006` is a harmless no-op (the column already exists from
`0002`). On a **drifted** project it is the repair step. `0001 → 0002 → 0006 →
0003 → 0005` therefore works for both cases.

Every file in the chain is additive/idempotent: `create table if not exists`,
`add column if not exists`, `create or replace function`, guarded
`do $$ ... $$` blocks, `drop policy if exists` before each `create policy`,
`create index if not exists`, and bucket rows via `on conflict (id) do nothing`.
No row of application data is deleted or rewritten.

## 2. Migrations intentionally EXCLUDED

| File | Decision | Reason |
|---|---|---|
| `0004_ai_conversations.sql` | **DEFERRED** | AI conversation persistence stays in SQLite. Not used by the backend. |
| `0007_media_cross_user_sign.sql` | **REJECTED** | Would let any authenticated user read/sign any object in the private `media` bucket. Never apply. |
| `0008_group_chats.sql` | **NOT APPROVED** | Does not parse on PostgreSQL (`declare` syntax error); superseded by later candidates. |
| `0009_group_chat_hardening.sql` | **NOT APPROVED** | Candidate; conflicts with `0010`. |
| `0010_group_chat_trusted_creation.sql` | **NOT APPROVED** | Requires explicit owner approval, only together with `0011`, in order, on a non-production staging project. Never apply `0010` alone. |
| `0011_group_chat_client_revoke.sql` | **NOT APPROVED** | Same restriction as `0010`. |
| `0012_messaging_unread_view.sql` | **NOT APPROVED** | Candidate only; the app computes unread in the client today. |

## 3. Owner procedure (Supabase Dashboard → SQL Editor)

> Do this on a staging/non-production project first. Take a backup/snapshot
> before running anything (Dashboard → Database → Backups, or `pg_dump`).

### Step 0 — Record the current state (read-only)

Run the "Verification" queries in §4 **before** applying anything and save the
output. This is the only reliable evidence of what is already applied — SQL
Editor runs are not recorded in `supabase_migrations.schema_migrations`.

### Step 1 — Apply, one file at a time, in this order

For each file: open the file from `supabase/migrations/`, paste its full
contents into SQL Editor, click **Run**, confirm it succeeded, then move on.

1. `supabase/migrations/0001_foundation.sql`
2. `supabase/migrations/0002_messages_realtime.sql`
3. `supabase/migrations/0006_chat_members_last_read_at.sql`
4. `supabase/migrations/0003_chat_authorization.sql`
5. `supabase/migrations/0005_profile_privacy.sql`

All five are safe to re-run; if a previous partial attempt exists, re-running
the file from the top is the recovery step for that file.

### Step 2 — Verify

Run every query in §4 and compare with the expected results.

### Step 3 — Report back

Record which of the five files were already present before Step 1 and which
were applied, so the repository can record real deployment evidence.
No claim that the remote project is migrated should be made without that
evidence.

## 4. Verification queries and expected results

Run these in SQL Editor after Step 1.

### 4.1 Required columns (expect 4 rows)

```sql
select table_name, column_name
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'profiles'     and column_name = 'is_private') or
    (table_name = 'chats'        and column_name in ('direct_participant_low', 'direct_participant_high')) or
    (table_name = 'chat_members' and column_name = 'last_read_at')
  )
order by table_name, column_name;
```

Expected:

```
chats          | direct_participant_high
chats          | direct_participant_low
chat_members   | last_read_at
profiles       | is_private
```

### 4.2 Required functions (expect 4 rows)

```sql
select p.proname, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('handle_new_user', 'set_updated_at', 'is_chat_member', 'create_direct_chat')
order by p.proname;
```

Expected:

```
create_direct_chat | partner_user_id uuid
handle_new_user    | 
is_chat_member     | target_chat_id uuid
set_updated_at     | 
```

`create_direct_chat` must be the **0005** (privacy-aware) version:

```sql
select prosrc like '%is_private%'         as has_privacy_check,
       prosrc like '%Chat access is not authorized%' as preserves_existing_members,
       prosrc like '%Chat participant is not available%' as hides_private_profiles
from pg_proc
where proname = 'create_direct_chat';
```

Expected: `true | true`.

### 4.3 Policies (expect the rows listed)

```sql
select schemaname, tablename, policyname, cmd
from pg_policies
where (schemaname = 'public'  and tablename in ('profiles', 'chats', 'chat_members', 'messages'))
   or (schemaname = 'storage' and tablename = 'objects')
order by schemaname, tablename, policyname;
```

Expected public policies:

```
profiles     | profiles_select_visible              | SELECT
profiles     | profiles_insert_self                 | INSERT
profiles     | profiles_update_self                 | UPDATE
chats        | chats_select_member           | SELECT
chat_members | chat_members_select_member           | SELECT
chat_members | chat_members_update_own_read_marker  | UPDATE
messages     | messages_select_member        | SELECT
messages     | messages_insert_member               | INSERT
```

Must **NOT** exist: `profiles_select_authenticated`, `chats_insert_authenticated`,
`chat_members_select_own`, `chat_members_insert_own`, `chat_members_update_own`,
`messages_update_own`, `messages_delete_own`, `media_select_authenticated`.

Expected storage (`storage.objects`) policies (bucket-scoped):

```
avatars_* (own folder)                avatars
media_select_own               media
media_insert_authenticated            media
media_delete_own               media
```

There must be **no** policy granting `media` SELECT for every authenticated user
(that is what rejected `0007` would have added).

### 4.4 Grants (expect no `anon` rows; authenticated limited)

```sql
select table_name, grantee, string_agg(distinct privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('chats', 'chat_members', 'messages', 'profiles')
  and grantee in ('anon', 'authenticated')
group by table_name, grantee
order by table_name, grantee;
```

Expected: no rows for `anon`. For `authenticated`: `SELECT` on
`chats`, `chat_members`, `messages`, `profiles` and `INSERT` on `messages`.
(The column-level grant `update (last_read_at)` on `chat_members` added by
`0003` is verified separately:)

```sql
select table_name, column_name, privilege_type
from information_schema.column_privileges
where table_schema = 'public' and table_name = 'chat_members'
  and grantee = 'authenticated' and privilege_type = 'UPDATE';
```

Expected: `chat_members | last_read_at | UPDATE` (one row).

### 4.5 Storage buckets (expect 2 rows, both private)

```sql
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('avatars', 'media')
order by id;
```

Expected:

```
avatars | avatars | false | 5242880  | {image/jpeg,image/png,image/webp,image/gif}
media   | media   | false | 10485760 | {image/jpeg,image/png,image/webp,image/gif}
```

### 4.6 Indexes and trigger

```sql
select indexname
from pg_indexes
where schemaname = 'public'
  and indexname in ('chats_unique_direct_participants_idx', 'messages_chat_id_created_at_idx')
order by indexname;

select tgname
from pg_trigger
where tgrelid = 'public.profiles'::regclass
  and not tgisinternal;
```

Expected: both index names; trigger `profiles_set_updated_at`.

### 4.7 Realtime publication

```sql
select tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
  and schemaname = 'public'
order by tablename;
```

Expected: includes `messages` and `chat_members`.

## 5. Rollback / recovery

- Every migration in the chain is additive. The safest recovery is restoring the
  pre-change snapshot/backup taken in Step 0.
- `create or replace function` calls replace the previous function body; there is
  no automatic rollback script. If an apply fails mid-file, fix the cause and
  re-run that file from the top (it is idempotent).
- Only `storage.buckets` settings are updated (`file_size_limit`,
  `allowed_mime_types`) — no objects are deleted.
- `0003` revokes broad grants/policies (`chats_insert_authenticated`,
  `messages_update_own`, `messages_delete_own`) as a deliberate authorization
  tightening. If any client depended on client-side chat creation or message
  deletion, that behavior stops working by design.

## 6. Owner decisions still required

1. Confirm the target project (prefer staging) and take a backup.
2. Confirm whether the deployed project is in the "drifted" state (pre-`0002`
   `chat_members` without `last_read_at`); either way the order in §1 is safe.
3. Group-chat migrations (`0010` + `0011`, or `0009`): not approved. Requires a
   separate decision and a non-production staging project.
4. `0007` media cross-user signing: rejected; a replacement policy design needs
   an explicit owner decision (see `docs/adr/0001-media-access.md`).

## 7. Not covered here / not verified

- No remote SQL was executed.
- Local PostgreSQL/Supabase CLI execution of these files is currently **BLOCKED**
  (Docker daemon not running; no local PostgreSQL). Dependency analysis above
  was verified by reading the SQL files, not by executing them remotely.
- The repository's `supabase/tests/*.sql` pgTAP suites require a configured
  local Supabase/PostgreSQL environment to run.
