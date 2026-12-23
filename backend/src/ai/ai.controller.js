import { validateAIRequest } from "./ai.validation.js";
import { listConfiguredModels } from "./providers.js";

export class AIController {
    constructor(aiService) {
        this.aiService = aiService;
    }

    models = (req, res) => {
        return res.status(200).json({ providers: listConfiguredModels() });
    };

    generate = async (req, res) => {
        const validation = validateAIRequest(req.body);
        if (validation.error) {
            return res.status(400).json({ message: validation.error });
        }

        try {
            const result = await this.aiService.generate(validation.data);
            return res.status(200).json(result);
        } catch (error) {
            console.error("AI request failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
                status: error?.status,
            });
            return res.status(error?.status === 503 ? 503 : 502).json({
                message: "The AI service is temporarily unavailable. Please try again shortly.",
            });
        }
    };
}

