import {
    createRequireSupabaseUser,
    verifySupabaseAccessToken,
} from "./supabaseAuthentication.js";
import { emitSecurityEvent } from "../lib/securityEvents.js";
import { identityService as defaultIdentityService } from "../src/auth/identity.provider.js";

/**
 * Canonical REST authentication for legacy Sequelize-backed routers.
 *
 * Requires a verified Supabase access token (canonical identity) and resolves
 * the mapped SQLite Users row through IdentityService. Fails closed with 403
 * when no mapping exists — it never auto-provisions or links accounts.
 *
 * On success:
 *   req.supabaseUserId  = Supabase UUID
 *   req.supabaseClaims  = verified JWT claims
 *   req.user            = legacy Users model instance (numeric `id`)
 */
export function createRequireLinkedSupabaseUser({
    verifyToken = verifySupabaseAccessToken,
    identity = defaultIdentityService,
} = {}) {
    const verifyBearer = createRequireSupabaseUser({ verifyToken });

    return function requireLinkedSupabaseUser(req, res, next) {
        verifyBearer(req, res, async () => {
            const supabaseUuid = req.user?.id;
            try {
                const legacyUser = await identity.resolveSupabaseUser(supabaseUuid);
                if (!legacyUser) {
                    emitSecurityEvent({
                        severity: "medium",
                        category: "authentication",
                        requestId: req.get("x-request-id"),
                        route: req.path,
                        outcome: "supabase_identity_not_provisioned",
                        sourceIp: req.ip,
                        rule: "supabase_identity_mapping_required",
                    });
                    return res.status(403).json({
                        message: "Identity is not provisioned.",
                        code: "identity_not_provisioned",
                    });
                }

                req.supabaseUserId = supabaseUuid;
                req.user = legacyUser;
                return next();
            } catch (error) {
                console.error("Identity mapping lookup is unavailable.", {
                    name: error instanceof Error ? error.name : "UnknownError",
                });
                return res.status(503).json({
                    message: "Authentication verification is temporarily unavailable.",
                });
            }
        });
    };
}

export const requireLinkedSupabaseUser = createRequireLinkedSupabaseUser();
