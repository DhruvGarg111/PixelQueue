const REFRESH_BUFFER_MS = 60_000;

export function isPresignedUrlExpiring(downloadUrl, now = Date.now()) {
    if (!downloadUrl) return true;

    try {
        const url = new URL(downloadUrl);
        const issued = url.searchParams.get("X-Amz-Date");
        const expiresSeconds = Number(url.searchParams.get("X-Amz-Expires"));
        const match = issued?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
        if (!match || !Number.isFinite(expiresSeconds)) return false;

        const [, year, month, day, hour, minute, second] = match;
        const issuedAt = Date.UTC(
            Number(year),
            Number(month) - 1,
            Number(day),
            Number(hour),
            Number(minute),
            Number(second)
        );
        return now + REFRESH_BUFFER_MS >= issuedAt + expiresSeconds * 1000;
    } catch {
        return false;
    }
}
