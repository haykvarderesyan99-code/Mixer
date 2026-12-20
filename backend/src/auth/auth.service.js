import { SAFE_USER } from "../../lib/attributes.js";

/**
 * Post-Phase-2 AuthService.
 *
 * Legacy credential issuance (signup/signin/OTP/JWT) is decommissioned.
 * The service now only supports:
 * - `foundByUsername` + `checkPassword` — legacy ownership proof for the
 *   explicit account-linking flow (`POST /auth/link`, contract D5).
 * - `findUser` — the Supabase-authenticated `/auth/user` profile read.
 *
 * Password hashing was removed: no active route creates or resets a legacy
 * password. `AccountService` owns its own bcrypt service for the (equally
 * legacy-password-scoped) account settings validators.
 */
export class AuthService {
    constructor(userModel, followModel, bcryptService, SAFE_USER) {
        this.userModel = userModel;
        this.followModel = followModel;
        this.bcryptService = bcryptService;
        this.SAFE_USER = SAFE_USER;
    }

    async foundByUsername(username) {
        return await this.userModel.findOne({ where: { username } });
    }

    async checkPassword(password, userPassword) {
        return await this.bcryptService.compare(password, userPassword);
    }

    async findUser({ id }) {
        return await this.userModel.findByPk(id, {
            attributes: this.SAFE_USER,
            include: [
                {
                    model: this.followModel,
                    as: "followings",
                    where: { approved: true },
                    required: false,
                    include: [
                        {
                            model: this.userModel,
                            as: "receiver",
                            attributes: this.SAFE_USER,
                        },
                    ],
                },
                {
                    model: this.followModel,
                    as: "followers",
                    where: { approved: true },
                    required: false,
                    include: [
                        {
                            model: this.userModel,
                            as: "sender",
                            attributes: this.SAFE_USER,
                        },
                    ],
                },
                "posts",
            ],
        });
    }
}
