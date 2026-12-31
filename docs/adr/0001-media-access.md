# ADR 0001 — Media Access Model (Supabase Storage)

**Status:** Accepted for the current milestone (owner-only retrieval). Cross-viewer access is
**NOT IMPLEMENTED** and requires an owner decision (see "Owner decisions").

## Context

- The `media` Supabase Storage bucket is **private** (`public = false`). Storage policies from
  `0001`/`0002`/`0003` restrict SELECT/INSERT/DELETE to the uploader's per-user folder
  `(storage.foldername(name))[1] = auth.uid()::text`.
- Post metadata lives in SQLite; Storage RLS cannot join against posts, so it cannot decide
  post-level visibility (private accounts, approved follows, blocks, deleted posts).
- Post media paths are stored in `Posts.postImage` as `{supabaseUserId}/{uuid}.{ext}`. Only the
  server generates them (upload response); clients never control the path.
- The frontend has the Supabase URL and publishable (anon) key and the user's session token, so
  **Storage REST endpoints are directly reachable from a browser**. Any Storage policy that grants
  broad `SELECT` is therefore a public authorization boundary, not something the backend can gate.
- Candidate migration `0007_media_cross_user_sign.sql` proposed
  `CREATE POLICY ... ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'media')`.
  It was **independently rejected**: it lets every authenticated user read/sign every object in
  the bucket, breaks `supabase/tests/0006_storage_access.test.sql`, is not idempotent and
  duplicates existing policies. The file is preserved as a rejected candidate and must not be
  applied or replaced by another broad authenticated `SELECT`.

## Current enforced boundary (implemented)

1. Bucket stays private; only owner-folder upload/update/delete policies exist.
2. `GET /media/sign` is owner-only: the caller may sign only paths inside
   `` `${req.supabaseUserId}/` `` (checked in the controller and again in `assertOwnedPath`).
3. `GET /posts/:postId/media/sign` checks post existence and `canViewerAccessPost` first
   (private-account approval, blocks, own posts), signs only the stored `post.postImage` path
   (client-supplied paths are ignored), and then requires that the path belongs to the caller's
   folder. Post visibility is necessary but not sufficient: non-owner viewers get
   `403 { code: "media_owner_only" }` because the Storage `SELECT` policy would reject the signing
   request anyway.
4. `SupabaseStorage` sign/delete operations fail closed when no owning `userId` is supplied and
   enforce the owner-folder prefix in code as well as RLS. No service-role key is used anywhere in
   the backend or frontend.
5. Signed URLs are short-lived bearer tokens: default **10 minutes**, minimum 60 s, maximum
   **1 hour** (`clampSignedUrlExpiresIn`). They are never persisted in SQLite or browser storage;
   the database stores only the storage path. URLs and tokens are never logged.
6. Post deletion deletes the object with the owner's token and reports `mediaDeleted` honestly
   (`true`/`false`/`null` when the post has no media).
7. The frontend requests signed URLs on demand through the authorization-checked endpoint and
   performs at most one automatic re-sign per post per mount when an image fails to load.

**Consequence:** authorized followers can read a private-account post's text, comments and
reactions, but **cannot** display its image yet. The feed shows an explicit message for media
owned by another account instead of a broken image. This limitation is intentional and must not
be worked around with a broad Storage policy.

## Options for cross-viewer access (not implemented)

### Option A — Keep owner-only retrieval (current)
- **Pros:** smallest attack surface; no new schema or credentials; fully enforced by Storage RLS.
- **Cons:** non-owners cannot see post images.
- **Fit:** acceptable while media remains a single-user feature; no migration needed.

### Option B — Per-object / per-viewer access grants with Storage RLS (preferred long-term)
- **Design:** a Supabase table such as `public.media_access(path text, viewer uuid, ...)` with RLS,
  plus a Storage `SELECT` policy that allows a row only when
  `exists (select 1 from public.media_access a where a.path = name and a.viewer = auth.uid())`.
  Grants are created/revoked by the backend (or a `SECURITY DEFINER` RPC) when a post is created,
  deleted, or a follow/block changes. Only the uploader (or the RPC) may insert grants for their
  own folder.
- **Pros:** authorization enforced by Storage RLS for direct Supabase requests and backend calls
  alike; per-object/per-viewer, revocable; no service-role key; no bucket public.
- **Cons:** new Supabase migration (owner approval), grant lifecycle work (fan-out on follow/block/
  delete, revocation), and post metadata stays in SQLite so the backend must maintain grants.
- **Required schema/policies:** `media_access` table + RLS (insert only by grant manager, select
  only own viewer rows), a Storage `SELECT` policy restricted to granted paths, and enough grant
  rows to cover approved followers of private authors and all viewers of public posts.

### Option C — Authenticated backend media proxy with a least-privilege credential
- **Design:** `GET /posts/:postId/media` authenticates the viewer, runs `canViewerAccessPost`,
  then streams the object bytes from Supabase Storage using an explicitly owner-approved,
  least-privilege server credential (scoped to read on the `media` bucket, never exposed to the
  client, never used to bypass an authorization check).
- **Pros:** all authorization decisions in one place; Storage policies stay owner-only; URLs are
  never bearer tokens.
- **Cons:** backend bandwidth and latency; needs an approved server credential (owner decision);
  careful log redaction; caching considerations.

### Option D — Public bucket or broad authenticated SELECT (rejected)
- Making the bucket public or adding `USING (bucket_id = 'media')` exposes all private media to
  anyone (or any signed-in user) and defeats private-account/block semantics. **Not allowed.**

## Owner decisions required

1. Choose Option B (grant table + RLS migration) or Option C (proxy + approved server credential)
   before cross-viewer post media can be claimed as working.
2. If Option B: approve a new Supabase migration that creates `media_access` and the narrowly
   scoped Storage `SELECT` policy (must not be a blanket `bucket_id = 'media'` policy).
3. If Option C: approve the exact least-privilege credential and injection mechanism; do not use
   the service-role key as an authorization bypass.
4. Confirm media that must remain owner-only forever (e.g. future private chat attachments) stays
   outside any grant-based policy.

## References

- `backend/lib/supabaseStorage.js`, `backend/src/media/media.controller.js`,
  `backend/src/media/media.service.js`, `backend/src/post/post.controller.js`
- `supabase/migrations/0001_foundation.sql`, `0002_messages_realtime.sql`,
  `0003_chat_authorization.sql` (owner-only `media` policies), rejected
  `0007_media_cross_user_sign.sql`
- `supabase/tests/0006_storage_access.test.sql`
- `docs/SUPABASE_SCHEMA_DRIFT.md` (migration order and rejected candidate)
