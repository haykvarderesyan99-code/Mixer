import { MediaController } from "./media.controller.js";
import createMediaService from "./media.service.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";

const mediaServiceInstance = createMediaService();
const mediaController = new MediaController(mediaServiceInstance);

const loader = {};
loader.controllers = { mediaController };
loader.services = { mediaService: mediaServiceInstance };
loader.middlewares = { isAuthenticated: requireLinkedSupabaseUser };
export default loader;
