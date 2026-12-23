import { createPublicKey } from "node:crypto";
import jwt from "jsonwebtoken";
import { emitSecurityEvent } from "../lib/securityEvents.js";

export class AuthenticationConfigurationError extends Error {}
export class InvalidAccessTokenError extends Error {}
export class JwksUnavailableError extends Error {}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getIssuer(supabaseUrl) {
    if (!supabaseUrl) {
        throw new AuthenticationConfigurationError("SUPABASE_URL is not configured.");
    }

    let url;
    try {
        url = new URL(supabaseUrl);
    } catch {
        throw new AuthenticationConfigurationError("SUPABASE_URL is invalid.");
    }

    const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(isLocal && url.protocol === "http:")) {
        throw new AuthenticationConfigurationError("SUPABASE_URL must use HTTPS.");
    }

    return new URL("/auth/v1", url.origin).href.replace(/\/$/, "");
}

export function createJwksKeyResolver(fetcher = fetch) {
    let cachedKeys = [];
    let cachedAt = 0;
    let cachedUrl = "";
    let lastUnknownKidRefresh = 0;

    return async ({ kid, alg, issuer }) => {
        if (!kid) throw new InvalidAccessTokenError("Token key identifier is missing.");

        const jwksUrl = `${issuer}/.well-known/jwks.json`;
        const hadFreshCache =
            cachedUrl === jwksUrl && Date.now() - cachedAt < 5 * 60 * 1000;
        const loadKeys = async (refresh = false) => {
            if (!refresh && cachedUrl === jwksUrl && Date.now() - cachedAt < 5 * 60 * 1000) {
                return cachedKeys;
            }

            let response;
            try {
                response = await fetcher(jwksUrl, { signal: AbortSignal.timeout(5000) });
            } catch {
                throw new JwksUnavailableError("Supabase signing keys are unavailable.");
            }

            if (!response.ok) {
                throw new JwksUnavailableError("Supabase signing keys are unavailable.");
            }

            let document;
            try {
                document = await response.json();
            } catch {
                throw new JwksUnavailableError("Supabase signing keys are invalid.");
            }

            if (!Array.isArray(document?.keys)) {
                throw new JwksUnavailableError("Supabase signing keys are invalid.");
            }

            cachedKeys = document.keys;
            cachedAt = Date.now();
            cachedUrl = jwksUrl;
            return cachedKeys;
        };

        let keys = await loadKeys();
        let jwk = keys.find((key) => key.kid === kid);
        if (
            !jwk &&
            hadFreshCache &&
            Date.now() - lastUnknownKidRefresh >= 30 * 1000
        ) {
            lastUnknownKidRefresh = Date.now();
            keys = await loadKeys(true);
            jwk = keys.find((key) => key.kid === kid);
        }

        if (!jwk || (jwk.alg && jwk.alg !== alg) || (jwk.use && jwk.use !== "sig")) {
            throw new InvalidAccessTokenError("Token signing key is not recognized.");
        }

        try {
            return createPublicKey({ key: jwk, format: "jwk" });
        } catch {
            throw new JwksUnavailableError("Supabase signing key could not be loaded.");
        }
    };
}

const resolveSigningKey = createJwksKeyResolver();

export async function verifySupabaseAccessToken(
    token,
    {
        supabaseUrl = process.env.SUPABASE_URL,
        jwtSecret = process.env.SUPABASE_JWT_SECRET,
        signingKeyResolver = resolveSigningKey,
        now = Date.now(),
    } = {},
) {
    const issuer = getIssuer(supabaseUrl);
    const decoded = jwt.decode(token, { complete: true });
    const header = decoded?.header;
    if (!header || typeof decoded.payload !== "object" || !decoded.payload) {
        throw new InvalidAccessTokenError("Access token is malformed.");
    }

    let key;
    if (header.alg === "HS256") {
        if (!jwtSecret) {
            throw new AuthenticationConfigurationError(
                "SUPABASE_JWT_SECRET is required for HS256 Supabase tokens.",
            );
        }
        key = jwtSecret;
    } else if (header.alg === "RS256" || header.alg === "ES256") {
        key = await signingKeyResolver({ kid: header.kid, alg: header.alg, issuer });
    } else {
        throw new InvalidAccessTokenError("Access token algorithm is not supported.");
    }

    let claims;
    try {
        claims = jwt.verify(token, key, {
            algorithms: [header.alg],
            audience: "authenticated",
            issuer,
        });
    } catch {
        throw new InvalidAccessTokenError("Access token is invalid.");
    }

    if (
        typeof claims !== "object" ||
        !claims ||
        typeof claims.sub !== "string" ||
        !uuidPattern.test(claims.sub) ||
        claims.role !== "authenticated" ||
        !Number.isFinite(claims.exp) ||
        claims.exp * 1000 <= now
    ) {
        throw new InvalidAccessTokenError("Access token claims are invalid.");
    }

    return claims;
}

export function createRequireSupabaseUser({ verifyToken = verifySupabaseAccessToken } = {}) {
    return async function requireSupabaseUser(req, res, next) {
        const authorization = req.get("authorization") || "";
        const match = /^Bearer ([^\s]+)$/i.exec(authorization);
        if (!match || match[1].length > 8192) {
            emitSecurityEvent({
                severity: "medium",
                category: "authentication",
                requestId: req.get("x-request-id"),
                route: req.path,
                outcome: "missing_or_malformed_bearer_token",
                sourceIp: req.ip,
                rule: "supabase_bearer_required",
            });
            return res.status(401).json({ message: "Unauthorized." });
        }

        try {
            const claims = await verifyToken(match[1]);
            req.user = { id: claims.sub };
            req.supabaseClaims = claims;
            return next();
        } catch (error) {
            if (error instanceof InvalidAccessTokenError) {
                emitSecurityEvent({
                    severity: "medium",
                    category: "authentication",
                    requestId: req.get("x-request-id"),
                    route: req.path,
                    outcome: "invalid_supabase_access_token",
                    sourceIp: req.ip,
                    rule: "supabase_bearer_verification",
                });
                return res.status(401).json({ message: "Unauthorized." });
            }

            console.error("Supabase token verification is unavailable.", {
                name: error instanceof Error ? error.name : "UnknownError",
            });
            return res.status(503).json({ message: "Authentication verification is temporarily unavailable." });
        }
    };
}

export const requireSupabaseUser = createRequireSupabaseUser();
