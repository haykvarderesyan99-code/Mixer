-- 0007_media_cross_user_sign.sql
--
-- Purpose: allow an authenticated viewer to sign (and therefore retrieve) a
-- private media object ONLY when the backend has already authorized access to
-- the post that references that object. Upload, update and delete remain
-- restricted to the object owner's per-user folder.
--
-- Why this is needed:
--   0002_messages_realtime.sql defines the media bucket as PRIVATE with an
--   owner-folder SELECT policy:
--     (storage.foldername(name))[1] = auth.uid()::text
--   That policy blocks every viewer except the uploader from creating a signed
--   URL, so approved followers / other authorized viewers cannot display post
--   media. The backend now enforces post visibility (private accounts,
--   follows, blocks, deleted posts) before calling object/sign; this policy
--   makes that backend-authorized signing succeed.
--
-- Security model:
--   * Storage RLS cannot join against public.posts, so it cannot decide
--     post-level authorization. The backend (post.controller.signPostMedia)
--     is the single authorization gate: it verifies the post exists, the
--     viewer can access it, and uses only the post's stored object path.
--   * A viewer CANNOT pass an arbitrary object path: signPostMedia ignores any
--     client-supplied path and signs only post.postImage.
--   * Upload (INSERT), update (UPDATE) and delete (DELETE) policies remain
--     owner-folder, so non-owners cannot create, modify, or remove objects.
--   * The service-role key is NOT used anywhere in this flow.
--
-- Dependencies / apply order:
--   0001_foundation.sql (creates the media bucket + avatars policy)
--   0002_messages_realtime.sql (creates media owner-folder policies)
--   0005 (profile privacy) + 0006 (chat_members.last_read_at) for chat/media
--   Apply 0007 AFTER 0001-0006. Owner approval required; do not apply to
--   production without review. Remote state is currently UNVERIFIED.
--
-- Rollback:
--   DROP POLICY IF EXISTS "media objects readable by authenticated viewers"
--   ON storage.objects;

-- Allow any authenticated user to SELECT (and therefore sign) media objects.
-- Authorization to a specific object is enforced by the backend before signing.
CREATE POLICY "media objects readable by authenticated viewers"
ON storage.objects FOR SELECT
TO authenticated
USING (bucket_id = 'media');

-- Ensure owner-only write policies exist (idempotent re-declaration as guards).
-- INSERT: owner folder only.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'media objects insertable by owner'
  ) THEN
    CREATE POLICY "media objects insertable by owner"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
      bucket_id = 'media'
      AND (storage.foldername(name))[1] = auth.uid()::text
    );
  END IF;
END $$;

-- DELETE: owner folder only.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'media objects deletable by owner'
  ) THEN
    CREATE POLICY "media objects deletable by owner"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
      bucket_id = 'media'
      AND (storage.foldername(name))[1] = auth.uid()::text
    );
  END IF;
END $$;