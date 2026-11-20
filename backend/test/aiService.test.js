import test from "node:test";
import assert from "node:assert/strict";
import { AIService } from "../src/ai/ai.service.js";

test("does not return a fabricated response when the provider key is missing", async () => {
    const previousKey = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;

    try {
        await assert.rejects(
            new AIService().generate({ prompt: "hello", mode: "chat", tone: "professional" }),
            (error) => error.status === 503,
        );
    } finally {
        if (previousKey === undefined) {
            delete process.env.DEEPSEEK_API_KEY;
        } else {
            process.env.DEEPSEEK_API_KEY = previousKey;
        }
    }
});
