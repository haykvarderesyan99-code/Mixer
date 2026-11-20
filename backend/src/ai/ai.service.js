const DEEPSEEK_API_URL = "https://api.deepseek.com/v1/chat/completions";

const modePrompts = {
    chat: "You are Mixer AI, a helpful, intelligent assistant for the Mixer social platform. Be concise, friendly, and helpful.",
    caption: "You are a creative social media caption writer for Mixer. Generate engaging, trendy captions with hashtags. Keep them punchy and under 150 characters unless requested otherwise.",
    rewrite: "You are an expert tone rewriter for Mixer. Rewrite the user's text into the requested tone (professional, casual, funny, inspirational, or formal) while preserving the core message.",
    summarize: "You are a concise content summarizer. Provide clear summaries with bullet points where appropriate."
};

export class AIService {
    async generate({ prompt, messages, mode, tone }) {
        const apiKey = process.env.DEEPSEEK_API_KEY;
        if (!apiKey) {
            const error = new Error("AI provider is not configured.");
            error.status = 503;
            throw error;
        }

        const systemPrompt = modePrompts[mode];
        const formattedMessages = [
            { role: "system", content: mode === "rewrite" ? `${systemPrompt} Tone: ${tone}` : systemPrompt }
        ];

        if (messages) {
            formattedMessages.push(...messages);
        } else if (prompt) {
            formattedMessages.push({ role: "user", content: prompt });
        }

        try {
            const response = await fetch(DEEPSEEK_API_URL, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`,
                },
                body: JSON.stringify({
                    model: "deepseek-chat",
                    messages: formattedMessages,
                    max_tokens: 512,
                    temperature: 0.7,
                    stream: false,
                }),
                signal: AbortSignal.timeout(20000),
            });

            if (!response.ok) {
                const error = new Error("AI provider returned an unsuccessful response.");
                error.status = 503;
                throw error;
            }

            const data = await response.json();
            const reply = data.choices?.[0]?.message?.content;
            if (typeof reply !== "string" || !reply.trim()) {
                throw new Error("AI provider returned an invalid response.");
            }

            return {
                source: "deepseek",
                content: reply,
                mode,
                timestamp: new Date().toISOString()
            };
        } catch (error) {
            console.error("AI provider request failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
                status: error?.status,
            });
            const unavailable = new Error("AI provider request failed.");
            unavailable.status = 503;
            throw unavailable;
        }
    }
}

