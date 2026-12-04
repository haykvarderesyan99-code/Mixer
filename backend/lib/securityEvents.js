import { createHash, randomUUID } from "node:crypto";

const allowedSeverities = new Set(["low", "medium", "high", "critical"]);

export function hashSourceIp(sourceIp) {
    if (typeof sourceIp !== "string" || !sourceIp) return null;
    return createHash("sha256").update(sourceIp).digest("hex").slice(0, 16);
}

export function createSecurityEvent({
    severity = "medium",
    category,
    actorId = null,
    requestId = null,
    route = null,
    outcome,
    sourceIp = null,
    rule = null,
}) {
    if (!category || !outcome) {
        throw new TypeError("Security event category and outcome are required.");
    }

    return {
        event: "mixer.security",
        eventId: randomUUID(),
        timestamp: new Date().toISOString(),
        severity: allowedSeverities.has(severity) ? severity : "medium",
        category,
        actorId: typeof actorId === "string" ? actorId.slice(0, 128) : null,
        requestId: typeof requestId === "string" ? requestId.slice(0, 128) : null,
        route: typeof route === "string" ? route.slice(0, 256) : null,
        outcome,
        sourceIpHash: hashSourceIp(sourceIp),
        rule,
    };
}

export function emitSecurityEvent(event) {
    console.warn(JSON.stringify(createSecurityEvent(event)));
}
