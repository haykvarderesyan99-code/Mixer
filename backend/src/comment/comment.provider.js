import models from "../../config/database/index.js";
import { NotificationService } from "../notification/notification.service.js";
import deleteCommentValidator from "./validators/delete-comment.validator.js";
import reactValidator from "./validators/react.validator.js";
import { SAFE_USER } from "../../lib/attributes.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";
import { CommentController } from "./comment.controller.js";
import { CommentService } from "./comment.service.js";
import { authService } from "../auth/auth.provider.js";

const commentService = new CommentService(
    models.User,
    models.Comment,
    models.CommentReaction,
    SAFE_USER,
    models.Post,
    models.Follow,
    models.Block
);
const commentController = new CommentController(commentService, models.User, SAFE_USER, new NotificationService(models.Notification, models.User, SAFE_USER));

const loader = {};

loader.services = {
    commentService,
    authService,
};

loader.controllers = {
    commentController,
};

loader.middlewares = {
    isAuthenticated: requireLinkedSupabaseUser,
};

loader.validators = {
    deleteCommentValidator: deleteCommentValidator.bind(
        null,
        loader.services.commentService
    ),
    reactValidator: reactValidator.bind(null, loader.services.commentService),
};

export default loader;
