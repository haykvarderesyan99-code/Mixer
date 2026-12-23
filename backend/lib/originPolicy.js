export function createOriginPolicy(allowedOrigins, allowLoopbackOrigins) {
    return (origin, callback) => {
        if (!origin) {
            callback(null, true);
            return;
        }

        let isLoopbackOrigin = false;
        try {
            const { hostname } = new URL(origin);
            isLoopbackOrigin = hostname === "localhost" || hostname === "127.0.0.1";
        } catch {
            // Invalid origins fall through to the deny callback.
        }

        if (isLoopbackOrigin && !allowLoopbackOrigins) {
            callback(new Error("Origin is not allowed by CORS"));
            return;
        }

        if (allowedOrigins.includes(origin) || (isLoopbackOrigin && allowLoopbackOrigins)) {
            callback(null, true);
            return;
        }

        callback(new Error("Origin is not allowed by CORS"));
    };
}
