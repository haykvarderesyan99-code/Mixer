export class AccountController {
    constructor(service) {
        this.service = service;

        this.getUserInfo = this.getUserInfo.bind(this);
        this.searchUsers = this.searchUsers.bind(this);
        this.setAccountPrivacy = this.setAccountPrivacy.bind(this);
        this.handleAvatarUpload = this.handleAvatarUpload.bind(this);
        this.updateBio = this.updateBio.bind(this);
        this.updateTheme = this.updateTheme.bind(this);
        this.deleteAccount = this.deleteAccount.bind(this);
    }

    async getUserInfo(req, res) {
        const rawUsername = req.params.username;
        const username = typeof rawUsername === "string" ? rawUsername.trim() : "";
        if (!username || username.length > 64) {
            return res.status(404).send({ message: "User not found" });
        }

        const currentUserId = req.user?.id ?? null;

        // Authorization runs in the data-access path: posts, follows and
        // reactions are loaded only for viewers the service has authorized.
        let result;
        try {
            result = await this.service.findPublicProfile(username, currentUserId);
        } catch (error) {
            console.error("Profile lookup failed.", { name: error instanceof Error ? error.name : "UnknownError" });
            return res.status(503).send({ message: "Profile could not be loaded." });
        }

        // Unknown, deleted, suspended and blocked accounts share one 404 so
        // existence is not disclosed.
        if (result.visibility === "unavailable" || !result.user) {
            return res.status(404).send({ message: "User not found" });
        }
        const user = result.user;

        let relationship;
        let counts;
        try {
            [relationship, counts] = await Promise.all([
         this.service.getRelationshipStatus(currentUserId, user.id),
         this.service.getProfileCounts(user.id),
            ]);
        } catch (error) {
            console.error("Profile relationship lookup failed.", { name: error instanceof Error ? error.name : "UnknownError" });
            return res.status(503).send({ message: "Profile could not be loaded." });
        }

        const userObj = user.toJSON();
        if (userObj.posts && Array.isArray(userObj.posts)) {
            userObj.posts = userObj.posts.map((p) => {
                const likesCount = p.postReactions ? p.postReactions.length : 0;
                const commentsCount = p.postComments ? p.postComments.length : 0;
                const likedByMe = currentUserId
                    ? !!(p.postReactions || []).find((r) => r.userId === currentUserId)
                    : false;
                const { postReactions, postComments, ...rest } = p;
                return { ...rest, likesCount, commentsCount, likedByMe };
            });
        }

        return res.status(200).send({
            user: userObj,
            ...relationship,
            counts,
        });
    }

    async searchUsers(req, res) {
        const { text } = req.params;
        const rawLimit = Number.parseInt(req.query.limit, 10);
        const rawOffset = Number.parseInt(req.query.offset, 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
        const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
        try {
            const result = await this.service.findAllUsers(text, {
                viewerId: req.user?.id ?? null,
                limit,
                offset,
            });
            return res.status(200).send({ users: result.rows, total: result.count, limit, offset });
        } catch (error) {
            console.error("User search failed.", { name: error instanceof Error ? error.name : "UnknownError" });
            return res.status(503).send({ message: "User search could not be completed." });
        }
    }

    async setAccountPrivacy(req, res) {
        const { id } = req.user;
        const user = await this.service.changePrivacy(id);
        return res
            .status(200)
            .send({ isAccountPrivate: user.isAccountPrivate });
    }

    async changeUserEmail(_req, res) {
        return res.status(501).send({ message: "Email changes are not implemented." });
    }

    async changeUserPassword(_req, res) {
        return res.status(501).send({ message: "Password changes are not implemented." });
    }

    async handleAvatarUpload(req, res) {
        const user = await this.service.findUser({ id: req.user.id });
        user.avatar = req.file.filename;
        await user.save();
        return res.status(200).send({ picture: req.file.filename });
    }

    async updateBio(req, res) {
        const { id } = req.user;
        const { bio } = req.body;

        await this.service.setBio(id, bio);
        return res
            .status(200)
            .send({ bio, message: "Bio updated successfully!" });
    }

    async updateTheme(req, res) {
        const { id } = req.user;
        const { theme } = req.body;

        await this.service.setTheme(id, theme);
        return res.status(200).send({ theme });
    }

    async getUserSettings(req, res) {
        const { id } = req.user;
        const preferences = await this.service.getPreferences(id);
        return res.status(200).send({ preferences });
    }

    async updateUserSettings(req, res) {
        const { id } = req.user;
        const { preferences } = req.body;
        if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) {
            return res.status(400).send({ message: "Invalid preferences payload." });
        }
        await this.service.setPreferences(id, preferences);
        return res.status(200).send({ preferences });
    }

    async deleteAccount(req, res) {
        const userId = req.user?.id;
        if (userId === undefined) {
            return res.status(401).send({ message: "Unauthorized: no user context" });
        }
        // Prefer the transactional service path: it soft-deletes the user,
        // removes follows and cleans up chats left with no surviving member.
        if (typeof this.service.deleteUserAccount === "function") {
            const deleted = await this.service.deleteUserAccount(userId);
            if (!deleted) {
                return res.status(404).send({ message: "User not found" });
            }
            return res.status(200).send({ message: "Account successfully deleted" });
        }
        const user = await this.service.findUser({ id: userId });
        if (!user) {
            return res.status(404).send({ message: "User not found" });
        }
        // Soft delete: mark as deleted rather than hard remove
        user.deletedAt = new Date();
        await user.save();
        return res.status(200).send({ message: "Account successfully deleted" });
    }
}
