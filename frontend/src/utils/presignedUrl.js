const REFRESH_BUFFER_MS = 60_000;

function decodeBase64Url(str) {
    let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4) {
        base64 += "=";
    }
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

export function isPresignedUrlExpiring(downloadUrl, now = Date.now()) {
    if (!downloadUrl) return true;

    try {
        const base =
            typeof window !== "undefined" && window.location?.origin
                ? window.location.origin
                : "http://localhost";
        const url = new URL(downloadUrl, base);

        // 1. S3 / MinIO Presigned URL
        const amzDate = url.searchParams.get("X-Amz-Date");
        const amzExpires = Number(url.searchParams.get("X-Amz-Expires"));
        if (amzDate && Number.isFinite(amzExpires)) {
            const match = amzDate.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
            if (!match) return true;
            const [, year, month, day, hour, minute, second] = match;
            const issuedAt = Date.UTC(
                Number(year),
                Number(month) - 1,
                Number(day),
                Number(hour),
                Number(minute),
                Number(second)
            );
            return now + REFRESH_BUFFER_MS >= issuedAt + amzExpires * 1000;
        }

        // 2. Compact Local Storage HMAC Token
        const token = url.searchParams.get("token");
        if (token) {
            const parts = token.split(".");
            if (parts.length !== 2 || !parts[0]) {
                return true;
            }
            try {
                const jsonStr = decodeBase64Url(parts[0]);
                const payload = JSON.parse(jsonStr);
                if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
                    return true;
                }
                const expiresAtMs = payload.exp * 1000;
                return now + REFRESH_BUFFER_MS >= expiresAtMs;
            } catch {
                return true;
            }
        }

        return false;
    } catch {
        return true;
    }
}
