import models from "../../config/database/index.js";
import { SAFE_USER } from "../../lib/attributes.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";
import { AcademyService } from "./academy.service.js";
import { AcademyController } from "./academy.controller.js";

const academyService = new AcademyService(models.LessonProgress, models.User, SAFE_USER);
const academyController = new AcademyController(academyService);

const loader = {};
loader.services = { academyService };
loader.controllers = { academyController };
loader.middlewares = { isAuthenticated: requireLinkedSupabaseUser };
export default loader;
