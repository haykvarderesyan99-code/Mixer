/**
 * Media service — Supabase Storage backend (Phase 3 · Storage migration).
 *
 * Uploads are streamed to the private `media` Supabase Storage bucket under a
 * per-user folder (`{supabaseUserId}/{uuid}{ext}`). Retrieval uses short-lived
 * signed URLs so private media is never publicly accessible. The Supabase
 * service-role key is never used; all operations carry the caller's access token
 * and are gated by RLS ownership policies.
 */
import { SupabaseStorage } from "../../lib/supabaseStorage.js";

export default function createMediaService() {
    return {
        /**
         * Upload a file already staged on disk by multer.
         * `filePath` is the local temp path; `userId` is the Supabase UUID;
         * `userToken` is the caller's Supabase access token.
         */
        async upload({ filePath, mimetype, size, originalName, userId, userToken }) {
            const storage = new SupabaseStorage({ userToken });
            return await storage.upload({
                filePath,
                mimetype,
                size,
                originalName,
                userId,
            });
        },

        /**
         * Generate a signed retrieval URL for a stored media path.
         */
        async signUrl({ path, expiresIn, userToken }) {
            const storage = new SupabaseStorage({ userToken });
            return await storage.signUrl(path, expiresIn);
        },

        static: {
            buckets: () => SupabaseStorage.buckets(),
            maxSize: () => SupabaseStorage.maxSize(),
        },
    };
}
