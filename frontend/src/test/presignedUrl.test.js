import { describe, expect, it } from "vitest";
import { isPresignedUrlExpiring } from "../utils/presignedUrl";

const issuedAt = Date.UTC(2026, 7, 29, 8, 0, 0);

describe("isPresignedUrlExpiring", () => {
    it("keeps a fresh MinIO URL", () => {
        const url = "https://images.test/photo?X-Amz-Date=20260829T080000Z&X-Amz-Expires=900";

        expect(isPresignedUrlExpiring(url, issuedAt + 5 * 60_000)).toBe(false);
    });

    it("refreshes shortly before expiration", () => {
        const url = "https://images.test/photo?X-Amz-Date=20260829T080000Z&X-Amz-Expires=900";

        expect(isPresignedUrlExpiring(url, issuedAt + 14 * 60_000)).toBe(true);
    });

    it("refreshes malformed S3 expiry metadata instead of trusting it", () => {
        const url = "https://images.test/photo?X-Amz-Date=not-a-date&X-Amz-Expires=900";
        expect(isPresignedUrlExpiring(url, issuedAt)).toBe(true);
    });

    it("refreshes a missing URL but leaves public URLs alone", () => {
        expect(isPresignedUrlExpiring(null, issuedAt)).toBe(true);
        expect(isPresignedUrlExpiring("https://images.test/public/photo.png", issuedAt)).toBe(
            false
        );
    });

    // PQ-29: Compact local storage URL tests
    const makeLocalToken = (expSeconds) => {
        const payload = JSON.stringify({ k: "test.jpg", m: "GET", exp: expSeconds });
        const b64 = btoa(payload).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        return `${b64}.dummy_signature`;
    };

    it("handles relative local fresh URLs", () => {
        const exp = Math.floor(issuedAt / 1000) + 900; // 15 mins
        const url = `/api/v1/storage/download/test.jpg?token=${makeLocalToken(exp)}`;
        expect(isPresignedUrlExpiring(url, issuedAt + 5 * 60_000)).toBe(false);
    });

    it("handles relative local near-expiry URLs", () => {
        const exp = Math.floor(issuedAt / 1000) + 900; // 15 mins
        const url = `/api/v1/storage/download/test.jpg?token=${makeLocalToken(exp)}`;
        // Within 60s buffer
        expect(isPresignedUrlExpiring(url, issuedAt + 14.5 * 60_000)).toBe(true);
    });

    it("handles expired local URLs", () => {
        const exp = Math.floor(issuedAt / 1000) + 900;
        const url = `/api/v1/storage/download/test.jpg?token=${makeLocalToken(exp)}`;
        expect(isPresignedUrlExpiring(url, issuedAt + 20 * 60_000)).toBe(true);
    });

    it("triggers refresh for malformed local tokens", () => {
        expect(
            isPresignedUrlExpiring(
                "/api/v1/storage/download/test.jpg?token=invalid_no_dot",
                issuedAt
            )
        ).toBe(true);
        expect(
            isPresignedUrlExpiring("/api/v1/storage/download/test.jpg?token=not_json.sig", issuedAt)
        ).toBe(true);
    });
});
