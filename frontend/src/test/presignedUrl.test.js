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

    it("refreshes a missing URL but leaves public URLs alone", () => {
        expect(isPresignedUrlExpiring(null, issuedAt)).toBe(true);
        expect(isPresignedUrlExpiring("https://images.test/public/photo.png", issuedAt)).toBe(
            false
        );
    });
});
