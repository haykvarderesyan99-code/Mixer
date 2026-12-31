import { randomBytes } from "node:crypto";
import { parseSupabaseUserId } from "../../lib/supabaseChatAccess.js";

/**
 * Transitional identity service mapping Supabase UUIDs to legacy numeric
 * Sequelize User IDs.
 *
 * Supabase auth.users.id (UUID) is the canonical identity for Supabase-backed
 * users. Legacy numeric IDs are internal compatibility identifiers for the
 * SQLite/Sequelize layer. This service never guesses, never auto-creates, and
 * never links accounts based on email matching alone.
 */
export class IdentityService {
    constructor(userModel) {
        this.userModel = userModel;

        this.resolveSupabaseUser = this.resolveSupabaseUser.bind(this);
        this.resolveSupabaseUserFromLegacy = this.resolveSupabaseUserFromLegacy.bind(this);
        this.createSupabaseMappedUser = this.createSupabaseMappedUser.bind(this);
        this.findUserBySupabaseId = this.findUserBySupabaseId.bind(this);
    }

    /**
     * Resolve a Supabase UUID to its mapped legacy numeric User record.
     *
     * @param {string} supabaseUuid - Supabase auth.users.id (UUID)
     * @returns {Promise<import("sequelize").Model|null>} The User record, or null if no mapping exists.
     */
    async resolveSupabaseUser(supabaseUuid) {
        const normalized = parseSupabaseUserId(supabaseUuid);
        if (!normalized) return null;

        // Suspended accounts (isSigninAllowed = false) do not resolve, so the
        // authentication chain fails closed for them.
        return await this.userModel.findOne({
            where: { supabase_id: normalized, isSigninAllowed: true },
            attributes: ["id", "username", "firstName", "lastName", "supabase_id", "isAccountPrivate"],
        });
    }

    /**
     * Resolve a legacy numeric User.id to its verified Supabase UUID mapping.
     *
     * Returns null when the user does not exist, has no supabase_id (NULL),
     * or has a malformed supabase_id. Never auto-creates or guesses a mapping.
     *
     * @param {number} legacyUserId - Legacy numeric User.id
     * @returns {Promise<import("sequelize").Model|null>} The User record, or null if unmapped.
     */
    async resolveSupabaseUserFromLegacy(legacyUserId) {
        if (typeof legacyUserId !== "number" || !Number.isSafeInteger(legacyUserId) || legacyUserId <= 0) {
            return null;
        }

        const user = await this.userModel.findByPk(legacyUserId, {
            attributes: ["id", "username", "firstName", "lastName", "supabase_id"],
        });
        if (!user?.supabase_id) return null;

        const normalized = parseSupabaseUserId(user.supabase_id);
        if (!normalized) return null;

        user.supabase_id = normalized;
        return user;
    }

    /**
     * Find a User by Supabase UUID (alias for resolveSupabaseUser).
     */
    async findUserBySupabaseId(supabaseUuid) {
        return await this.resolveSupabaseUser(supabaseUuid);
    }

    /**
     * Create or retrieve the legacy User mapping for a verified Supabase user.
     *
     * This is idempotent: if a mapping already exists for the Supabase UUID,
     * it is returned. Concurrent provisioning is handled by the database
     * UNIQUE constraint on supabase_id. Username collisions fall back to a
     * unique generated username without linking to any existing user.
     *
     * Note: The SQLite User model has no email column; email is never stored
     * or used for account matching.
     *
     * @param {string} supabaseUuid - Verified Supabase auth.users.id (UUID)
     * @param {Object} profile - { username, firstName, lastName }
     * @returns {Promise<{ user, created }>} The User record and whether it was newly created.
     * @throws {Error} If the UUID is invalid, conflicting, or a database error occurs.
     */
    async createSupabaseMappedUser(supabaseUuid, profile = {}) {
        if (!supabaseUuid || typeof supabaseUuid !== "string") {
            throw new Error("Supabase UUID is required.");
        }

        const normalized = parseSupabaseUserId(supabaseUuid);
        if (!normalized) {
            throw new Error("Invalid Supabase UUID format.");
        }

        const fallbackBase = `supabase_${normalized.replace(/-/g, "").slice(0, 12)}`;
        const requestedUsername =
            typeof profile.username === "string" ? profile.username.trim().slice(0, 64) : "";
        let candidateUsername = requestedUsername || fallbackBase;

        // Idempotent check first
        const existing = await this.userModel.findOne({
            where: { supabase_id: normalized },
            attributes: ["id", "username", "firstName", "lastName", "supabase_id"],
        });
        if (existing) {
            return { user: existing, created: false };
        }

        const firstName = typeof profile.firstName === "string" ? profile.firstName.trim().slice(0, 64) : "";
        const lastName = typeof profile.lastName === "string" ? profile.lastName.trim().slice(0, 64) : "";

        // Attempt create; on unique-constraint error, recover supabase_id race or handle username collision
        const maxAttempts = 5;
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
            try {
                const user = await this.userModel.create({
                    firstName,
                    lastName,
                    username: candidateUsername,
                    password: "", // No legacy password; Supabase is the identity provider
                    supabase_id: normalized,
                    isAccountPrivate: false,
                    isSigninAllowed: true,
                    avatar: "",
                    bio: "",
                    theme: "system",
                });
                return { user, created: true };
            } catch (error) {
                if (error?.name === "SequelizeUniqueConstraintError") {
                    const winner = await this.userModel.findOne({
                        where: { supabase_id: normalized },
                        paranoid: false,
                        attributes: ["id", "username", "firstName", "lastName", "supabase_id", "deletedAt"],
                    });
                    if (winner) {
                        if (winner.deletedAt) {
                            throw new Error("Supabase identity belongs to a deactivated account.");
                        }
                        if (String(winner.supabase_id).toLowerCase() === normalized) {
                            return { user: winner, created: false };
                        }
                        throw new Error("Supabase identity is already linked to a different account.");
                    }

                    // No mapping exists for this Supabase UUID -> collision was on username.
                    // Never link to an existing user by username; choose a collision-free username.
                    candidateUsername =
                        attempt === 0 && candidateUsername !== fallbackBase
                            ? fallbackBase
                            : `${fallbackBase}_${randomBytes(3).toString("hex")}`;
                    continue;
                }
                // Genuine database error — propagate
                throw error;
            }
        }

        throw new Error("Provisioning failed after multiple attempts.");
    }

    /**
     * Link an existing legacy User to a Supabase UUID (user-initiated account linking).
     *
     * Requires the caller to have already authenticated both identities. This
     * service does not verify credentials; the caller must ensure both
     * identities belong to the same person before invoking. Existing mappings
     * to a different Supabase UUID cannot be overwritten.
     *
     * @param {number} legacyUserId - Legacy numeric User.id
     * @param {string} supabaseUuid - Verified Supabase auth.users.id (UUID)
     * @returns {Promise<import("sequelize").Model>} The updated User record.
     * @throws {Error} If the supabase_id or legacy user already has a conflicting mapping.
     */
    async linkSupabaseToLegacy(legacyUserId, supabaseUuid) {
        if (typeof legacyUserId !== "number" || !Number.isSafeInteger(legacyUserId) || legacyUserId <= 0) {
            throw new Error("Invalid legacy user id.");
        }

        const normalized = parseSupabaseUserId(supabaseUuid);
        if (!normalized) {
            throw new Error("Invalid Supabase UUID format.");
        }

        const runLink = async (transaction) => {
            const txOptions = transaction ? { transaction } : {};

            const existingMapping = await this.userModel.findOne({
                where: { supabase_id: normalized },
                paranoid: false,
                attributes: ["id", "supabase_id", "deletedAt"],
                ...txOptions,
            });
            if (existingMapping && existingMapping.id !== legacyUserId) {
                throw new Error("Supabase identity is already linked to a different account.");
            }

            const user = await this.userModel.findByPk(legacyUserId, txOptions);
            if (!user) {
                throw new Error("Legacy user not found.");
            }

            if (user.supabase_id) {
                const existingNormalized = parseSupabaseUserId(user.supabase_id);
                if (existingNormalized === normalized) {
                    return user;
                }
                throw new Error("Legacy user is already linked to a different Supabase identity.");
            }

            user.supabase_id = normalized;
            try {
                await user.save(txOptions);
            } catch (error) {
                if (error?.name === "SequelizeUniqueConstraintError") {
                    throw new Error("Supabase identity is already linked to a different account.");
                }
                throw error;
            }
            return user;
        };

        if (typeof this.userModel.sequelize?.transaction === "function") {
            return await this.userModel.sequelize.transaction(runLink);
        }
        return await runLink(undefined);
    }

    /**
     * Move a Supabase UUID's mapping from an auto-provisioned placeholder row
     * to a proven legacy User row during explicit account linking.
     *
     * A placeholder is a row created by createSupabaseMappedUser: it has an
     * empty legacy password. The target legacy row must be unmapped, and the
     * placeholder must be mapped to exactly this UUID. On any conflict the
     * mapping is left unchanged.
     */
    async transferSupabaseMappingFromPlaceholder(placeholderUserId, legacyUserId, supabaseUuid) {
        if (typeof placeholderUserId !== "number" || !Number.isSafeInteger(placeholderUserId) || placeholderUserId <= 0) {
            throw new Error("Invalid placeholder user id.");
        }
        if (placeholderUserId === legacyUserId) {
            throw new Error("Placeholder and target account are the same.");
        }
        if (typeof legacyUserId !== "number" || !Number.isSafeInteger(legacyUserId) || legacyUserId <= 0) {
            throw new Error("Invalid legacy user id.");
        }

        const normalized = parseSupabaseUserId(supabaseUuid);
        if (!normalized) {
            throw new Error("Invalid Supabase UUID format.");
        }

        const runTransfer = async (transaction) => {
            const txOptions = transaction ? { transaction } : {};

            const placeholder = await this.userModel.findByPk(placeholderUserId, txOptions);
            if (!placeholder) {
                throw new Error("Placeholder user not found.");
            }
            if (parseSupabaseUserId(placeholder.supabase_id) !== normalized) {
                throw new Error("Placeholder is not mapped to this Supabase identity.");
            }
            if (typeof placeholder.password === "string" && placeholder.password.trim().length > 0) {
                throw new Error("Only auto-provisioned placeholder accounts can be re-linked.");
            }

            const legacy = await this.userModel.findByPk(legacyUserId, txOptions);
            if (!legacy) {
                throw new Error("Legacy user not found.");
            }
            if (legacy.supabase_id) {
                if (parseSupabaseUserId(legacy.supabase_id) === normalized) {
                    return legacy;
                }
                throw new Error("Legacy user is already linked to a different Supabase identity.");
            }

            placeholder.supabase_id = null;
            await placeholder.save(txOptions);

            legacy.supabase_id = normalized;
            try {
                await legacy.save(txOptions);
            } catch (error) {
                if (typeof this.userModel.sequelize?.transaction !== "function") {
                    placeholder.supabase_id = normalized;
                    await placeholder.save();
                }
                if (error?.name === "SequelizeUniqueConstraintError") {
                    throw new Error("Supabase identity is already linked to a different account.");
                }
                throw error;
            }
            return legacy;
        };

        if (typeof this.userModel.sequelize?.transaction === "function") {
            return await this.userModel.sequelize.transaction(runTransfer);
        }
        return await runTransfer(undefined);
    }

    /**
     * Unlink a Supabase UUID from a legacy User.
     *
     * Refuses to unlink an account that has no legacy password credential,
     * because doing so would leave the account inaccessible.
     *
     * @param {number} legacyUserId - Legacy numeric User.id
     * @returns {Promise<boolean>} True if unlinked, false if no mapping existed.
     */
    async unlinkSupabase(legacyUserId) {
        if (typeof legacyUserId !== "number" || !Number.isSafeInteger(legacyUserId) || legacyUserId <= 0) {
            throw new Error("Invalid legacy user id.");
        }

        const user = await this.userModel.findByPk(legacyUserId);
        if (!user) {
            throw new Error("Legacy user not found.");
        }

        if (!user.supabase_id) {
            return false;
        }

        if (typeof user.password !== "string" || user.password.trim().length === 0) {
            throw new Error("Cannot unlink Supabase identity from an account without a legacy password.");
        }

        user.supabase_id = null;
        await user.save();
        return true;
    }
}
