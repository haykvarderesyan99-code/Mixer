import models from "../../config/database/index.js";
import bcrypt from "bcrypt";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { BcryptService } from "./bcrypt.service.js";
import { SAFE_USER } from "../../lib/attributes.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";
import { identityService } from "./identity.provider.js";

const bcryptService = new BcryptService(bcrypt);
export const authService = new AuthService(
    models.User,
    models.Follow,
    bcryptService,
    SAFE_USER
);
const authController = new AuthController(authService);

export { identityService };

const loader = {};

loader.services = {
    authService,
    bcryptService,
    identityService,
};

loader.controllers = {
    authController,
};

loader.middlewares = {
    isAuthenticated: requireLinkedSupabaseUser,
};

export default loader;
