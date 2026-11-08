const DEEPSEEK_API_URL = "https://api.deepseek.com/v1/chat/completions";

const modePrompts = {
    chat: "You are Mixer AI, a helpful, intelligent assistant for the Mixer social platform. Be concise, friendly, and helpful.",
    caption: "You are a creative social media caption writer for Mixer. Generate engaging, trendy captions with hashtags. Keep them punchy and under 150 characters unless requested otherwise.",
    rewrite: "You are an expert tone rewriter for Mixer. Rewrite the user's text into the requested tone (professional, casual, funny, inspirational, or formal) while preserving the core message.",
    summarize: "You are a concise content summarizer. Provide clear summaries with bullet points where appropriate."
};

export class AIService {
    constructor() {
        this.apiKey = process.env.DEEPSEEK_API_KEY || "";
    }

    async generate({ prompt, messages = [], mode = "chat", tone = "professional", model = "deepseek-chat" }) {
        const apiKey = process.env.DEEPSEEK_API_KEY || this.apiKey;

        const systemPrompt = modePrompts[mode] || modePrompts.chat;
        const formattedMessages = [
            { role: "system", content: mode === "rewrite" ? `${systemPrompt} Tone: ${tone}` : systemPrompt }
        ];

        if (Array.isArray(messages) && messages.length > 0) {
            for (const m of messages) {
                if (m.role && m.content) {
                    formattedMessages.push({ role: m.role, content: String(m.content) });
                }
            }
        } else if (prompt) {
            formattedMessages.push({ role: "user", content: String(prompt) });
        }

        if (!apiKey) {
            // Safe fallback response when DEEPSEEK_API_KEY is not yet added in backend .env
            const userContent = prompt || (messages[messages.length - 1]?.content ?? "Mixer AI");
            return {
                source: "fallback",
                content: `[Mixer AI: DeepSeek key pending]\n\nReceived: "${userContent}".\nTo enable full DeepSeek inference, set DEEPSEEK_API_KEY in backend/.env.`,
                mode,
                timestamp: new Date().toISOString()
            };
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
                    max_tokens: 1024,
                    temperature: 0.7,
                    stream: false,
                }),
            });

            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`DeepSeek API error (${response.status}): ${errorText}`);
            }

            const data = await response.json();
            const reply = data.choices?.[0]?.message?.content || "(no response)";

            return {
                source: "deepseek",
                content: reply,
                mode,
                timestamp: new Date().toISOString()
            };
        } catch (error) {
            console.error("AIService DeepSeek error:", error.message);
            throw error;
        }
    }
}
