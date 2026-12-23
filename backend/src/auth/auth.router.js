import express from "express";
import init from "./auth.provider.js";
import { authLimiter } from "../../middlewares/rateLimiter.js";
import { requireSupabaseUser } from "../../middlewares/supabaseAuthentication.js";
import { createAccountLinkRouter } from "./account-link.router.js";

export const authRouter = express.Router();

const { authController } = init.controllers;
const { isAuthenticated } = init.middlewares;

// Phase 2A: legacy POST /auth/signup and POST /auth/signin (HS256 credential
// issuance) are decommissioned. Supabase Auth is the only authentication
// issuer; see docs/IDENTITY_ARCHITECTURE.md §2.

export function createSupabaseProvisionRouter({
    auth = requireSupabaseUser,
    identity = init.services.identityService,
    limiter = authLimiter,
} = {}) {
    const router = express.Router();
    router.post("/supabase-provision", auth, limiter, async (req, res) => {
        try {
            const supabaseUuid = req.user?.id;
            if (!supabaseUuid || typeof supabaseUuid !== "string") {
                return res.status(401).send({ message: "Supabase user identity not found." });
            }

            const { user, created } = await identity.createSupabaseMappedUser(
                supabaseUuid,
                {
                    username: req.supabaseClaims?.user_metadata?.username,
                    firstName:
                        req.supabaseClaims?.user_metadata?.first_name ??
                        req.supabaseClaims?.user_metadata?.display_name,
                    lastName: req.supabaseClaims?.user_metadata?.last_name,
                }
            );

            // Canonical contract D3: no legacy JWT is issued. The Supabase
            // access token is the only credential; the numeric id is derived
            // server-side on every request.
            return res.status(200).send({
                message: created
                    ? "Supabase identity provisioned."
                    : "Supabase identity already provisioned.",
                userId: user.id,
                supabaseId: user.supabase_id,
                created,
            });
        } catch (error) {
            if (
                error?.name === "SequelizeUniqueConstraintError" ||
                (error instanceof Error &&
                    (error.message.includes("already linked") ||
                        error.message.includes("deactivated account")))
            ) {
                return res.status(409).send({ message: "Supabase identity is already mapped." });
            }
            console.error("Supabase provisioning failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
            });
            return res.status(500).send({ message: "Provisioning failed." });
        }
    });
    return router;
}

/**
 * Provision or retrieve the legacy User mapping for a verified Supabase user.
 *
 * Requires a valid Supabase bearer token. The server verifies the token,
 * extracts the UUID sub claim, and creates or returns the corresponding
 * legacy User record with a supabase_id mapping. Idempotent and safe against
 * concurrent provisioning via the UNIQUE constraint on supabase_id.
 */
authRouter.use(createSupabaseProvisionRouter());
authRouter.use(createAccountLinkRouter());

authRouter.get("/user", isAuthenticated, authController.getUser);
