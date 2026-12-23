import models from "../../config/database/index.js";
import { SAFE_USER } from "../../lib/attributes.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";
import { NotificationService } from "./notification.service.js";
import { NotificationController } from "./notification.controller.js";

const notificationService = new NotificationService(models.Notification, models.User, SAFE_USER);
const notificationController = new NotificationController(notificationService);
const loader = {};
loader.services = { notificationService };
loader.controllers = { notificationController };
loader.middlewares = { isAuthenticated: requireLinkedSupabaseUser };
export default loader;
