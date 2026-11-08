import { rateLimit } from "express-rate-limit";

// Strict limiter for authentication endpoints — prevents brute-force and OTP abuse
export const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20, // 20 requests per window per IP
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { message: "Too many requests. Please wait a few minutes and try again." },
    skipSuccessfulRequests: false,
});

// Moderate limiter for sensitive account changes (email, password, delete)
export const accountLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { message: "Too many requests. Please wait a few minutes and try again." },
});

// General API limiter — protects against scraping and DoS
export const apiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 120, // 120 req/min per IP
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { message: "Rate limit exceeded. Please slow down." },
    skip: (req) => req.path === "/health", // skip health check
});

