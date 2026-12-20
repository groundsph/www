import { describe, it, expect, beforeAll } from "bun:test"
import { STORAGE_BUCKETS } from "@/utils/storage/types"

describe("CloudflareR2Provider.extractPathFromUrl", () => {
    beforeAll(() => {
        process.env.R2_ACCOUNT_ID = "test-account"
        process.env.R2_ACCESS_KEY_ID = "test-key"
        process.env.R2_SECRET_ACCESS_KEY = "test-secret"
        process.env.R2_BUCKET_NAME = "test-bucket"
        process.env.R2_PUBLIC_URL = "https://cdn.test"
    })

    it("still accepts a bare object path for private-bucket reads", async () => {
        const { CloudflareR2Provider } = await import(
            "@/utils/storage/providers/cloudflare-r2"
        )
        const provider = new CloudflareR2Provider()

        expect(
            provider.extractPathFromUrl(
                "user-1/proof.pdf",
                STORAGE_BUCKETS.OWNERSHIP_PROOFS
            )
        ).toBe("user-1/proof.pdf")
    })

    it("extracts the path from a full public URL", async () => {
        const { CloudflareR2Provider } = await import(
            "@/utils/storage/providers/cloudflare-r2"
        )
        const provider = new CloudflareR2Provider()

        expect(
            provider.extractPathFromUrl(
                "https://cdn.test/ownership-proofs/user-1/proof.pdf?t=1",
                STORAGE_BUCKETS.OWNERSHIP_PROOFS
            )
        ).toBe("user-1/proof.pdf")
    })
})
