import models from "../../config/database/index.js";
import { NotificationService } from "../notification/notification.service.js";
import acceptRequestValidator from "./validators/accept-request.validator.js";
import declineRequestValidator from "./validators/decline-request.validator.js";
import followValidator from "./validators/follow.validator.js";
import { FollowController } from "./follow.controller.js";
import { FollowService } from "./follow.service.js";
import { SAFE_USER } from "../../lib/attributes.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";
import { authService } from "../auth/auth.provider.js";
import { identityService } from "../auth/identity.provider.js";

const followService = new FollowService(models.User, models.Follow, SAFE_USER, models.Block);
const followController = new FollowController(followService, new NotificationService(models.Notification, models.User, SAFE_USER));

const loader = {};

loader.services = { authService, followService, identityService };

loader.controllers = { followController };

loader.validators = {
    acceptRequestValidator: acceptRequestValidator.bind(
        null,
        loader.services.followService
    ),
    declineRequestValidator: declineRequestValidator.bind(
        null,
        loader.services.followService
    ),
    followValidator: followValidator.bind(null, loader.services.followService),
};

loader.middlewares = {
    isAuthenticated: requireLinkedSupabaseUser,
};

export default loader;
