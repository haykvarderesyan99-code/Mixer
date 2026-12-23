import models from "../../config/database/index.js";
import { SAFE_USER } from "../../lib/attributes.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";
import { BlockService } from "./block.service.js";
import { BlockController } from "./block.controller.js";

const blockService = new BlockService(models.Block, models.Follow, models.User, SAFE_USER);
const blockController = new BlockController(blockService, models.User);

const loader = {};
loader.services = { blockService };
loader.controllers = { blockController };
loader.middlewares = { isAuthenticated: requireLinkedSupabaseUser };
export default loader;
