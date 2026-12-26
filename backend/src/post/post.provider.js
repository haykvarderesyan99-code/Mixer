import models from "../../config/database/index.js";
import { NotificationService } from "../notification/notification.service.js";
import deletePostValidator from "./validators/delete-post.validator.js";
import updatePostValidator from "./validators/update-post.validator.js";
import likeValidator from "./validators/like.validator.js";
import { PostController } from "./post.controller.js";
import { PostService } from "./post.service.js";
import createMediaService from "../media/media.service.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";
import { authService } from "../auth/auth.provider.js";
import { SAFE_USER } from "../../lib/attributes.js";

const notificationService = new NotificationService(models.Notification, models.User, SAFE_USER);
const mediaService = createMediaService();
const postService = new PostService(
    models.User,
    models.Post,
    models.Comment,
    models.PostReaction,
    models.CommentReaction,
    SAFE_USER,
    models.Follow,
    models.SavedPost,
    models.Block
);
const postController = new PostController(postService, mediaService, notificationService);

const loader = {};

loader.services = {
    authService,
    postService,
};

loader.controllers = {
    postController,
};

loader.middlewares = {
    isAuthenticated: requireLinkedSupabaseUser,
};

loader.validators = {
    deletePostValidator: deletePostValidator.bind(
        null,
        loader.services.postService
    ),
    updatePostValidator: updatePostValidator.bind(
        null,
        loader.services.postService
    ),
    likeValidator: likeValidator.bind(null, loader.services.postService),
};

export default loader;
