export class AIController {
    constructor(aiService) {
        this.aiService = aiService;
    }

    generate = async (req, res) => {
        try {
            const { prompt, messages, mode, tone, model } = req.body || {};
            if (!prompt && (!Array.isArray(messages) || messages.length === 0)) {
                return res.status(400).json({ message: "Either 'prompt' or 'messages' must be provided." });
            }

            const result = await this.aiService.generate({ prompt, messages, mode, tone, model });
            return res.status(200).json(result);
        } catch (error) {
            console.error("AIController error:", error);
            return res.status(500).json({
                message: error.message || "Failed to process AI request.",
                fallback: "The AI service is temporarily unavailable. Please try again shortly."
            });
        }
    };
}
