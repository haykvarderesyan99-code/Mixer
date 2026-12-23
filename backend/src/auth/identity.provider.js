import models from "../../config/database/index.js";
import { IdentityService } from "./identity.service.js";

/**
 * Shared IdentityService singleton bound to the Sequelize User model.
 * Kept in its own module so middleware can import it without importing the
 * full auth provider (which would create an import cycle with routers).
 */
export const identityService = new IdentityService(models.User);
