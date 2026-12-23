import express from "express";
import { requireSupabaseUser } from "../../middlewares/supabaseAuthentication.js";
import { authLimiter } from "../../middlewares/rateLimiter.js";
import { identityService as defaultIdentityService } from "./identity.provider.js";
import { authService as defaultAuthService } from "./auth.provider.js";
import { parseSupabaseUserId } from "../../lib/supabaseChatAccess.js";

const MAX_USERNAME_LENGTH = 64;
const MAX_PASSWORD_LENGTH = 200;

/**
 * Explicit, user-initiated legacy account linking (contract D5).
 *
 * POST /auth/link   — requires a verified Supabase bearer AND the legacy
 *                     username + password. Both identities are proven before
 *                     any mapping is written. There is no email/username-only
 *                     matching and no automatic link anywhere.
 * POST /auth/unlink — removes the mapping for the caller's own legacy row,
 *                     refused when the row has no legacy password.
 */
export function createAccountLinkRouter({
    auth = requireSupabaseUser,
    identity = defaultIdentityService,
    authService = defaultAuthService,
    limiter = authLimiter,
} = {}) {
    const router = express.Router();

    router.post("/link", auth, limiter, async (req, res) => {
        const supabaseUuid = req.user?.id;
        const normalizedSupabaseUuid = parseSupabaseUserId(supabaseUuid);
        if (!normalizedSupabaseUuid) {
            return res.status(401).json({ message: "Supabase user identity not found." });
        }

        const { username, password } = req.body ?? {};
        if (
            typeof username !== "string" ||
            typeof password !== "string" ||
            !username.trim() ||
            password.length === 0 ||
            username.trim().length > MAX_USERNAME_LENGTH ||
            password.length > MAX_PASSWORD_LENGTH
        ) {
            return res.status(400).json({ message: "Legacy username and password are required." });
        }

        try {
            const legacyUser = await authService.foundByUsername(username.trim());
            const legacyPassword = typeof legacyUser?.password === "string" ? legacyUser.password : "";
            const passwordMatches =
                legacyPassword.length > 0 &&
                (await authService.checkPassword(password, legacyPassword));

            if (!legacyUser || !passwordMatches) {
                return res.status(401).json({ message: "Legacy credentials are invalid." });
            }

            if (legacyUser.supabase_id) {
                if (parseSupabaseUserId(legacyUser.supabase_id) === normalizedSupabaseUuid) {
                    return res.status(200).json({ linked: true, userId: legacyUser.id, created: false });
                }
                return res.status(409).json({ message: "Legacy account is already linked to another identity." });
            }

            const currentMapping = await identity.resolveSupabaseUser(normalizedSupabaseUuid);
            if (currentMapping) {
                if (currentMapping.id === legacyUser.id) {
                    return res.status(200).json({ linked: true, userId: legacyUser.id, created: false });
                }
                // Only an auto-provisioned placeholder (empty legacy password)
                // may be moved; a populated linked account is never re-pointed.
                const moved = await identity.transferSupabaseMappingFromPlaceholder(
                    currentMapping.id,
                    legacyUser.id,
                    normalizedSupabaseUuid,
                );
                return res.status(200).json({ linked: true, userId: moved.id, created: false });
            }

            const linked = await identity.linkSupabaseToLegacy(legacyUser.id, normalizedSupabaseUuid);
            return res.status(200).json({ linked: true, userId: linked.id, created: true });
        } catch (error) {
            if (
                error instanceof Error &&
                /already linked|different account|different Supabase identity|placeholder/i.test(error.message)
            ) {
                return res.status(409).json({ message: "Account linking conflict." });
            }
            console.error("Legacy account linking failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
            });
            return res.status(500).json({ message: "Account linking failed." });
        }
    });

    router.post("/unlink", auth, limiter, async (req, res) => {
        const normalizedSupabaseUuid = parseSupabaseUserId(req.user?.id);
        if (!normalizedSupabaseUuid) {
            return res.status(401).json({ message: "Supabase user identity not found." });
        }

        try {
            const mapped = await identity.resolveSupabaseUser(normalizedSupabaseUuid);
            if (!mapped) {
                return res.status(404).json({ message: "No linked legacy account." });
            }

            const unlinked = await identity.unlinkSupabase(mapped.id);
            if (!unlinked) {
                return res.status(404).json({ message: "No linked legacy account." });
            }
            return res.status(200).json({ unlinked: true });
        } catch (error) {
            if (
                error instanceof Error &&
                error.message.includes("without a legacy password")
            ) {
                return res.status(409).json({ message: "Account cannot be unlinked without a legacy password." });
            }
            console.error("Legacy account unlinking failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
            });
            return res.status(500).json({ message: "Account unlinking failed." });
        }
    });

    return router;
}
