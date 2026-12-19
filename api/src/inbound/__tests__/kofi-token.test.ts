import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { verifyKofiWebhookToken } from "../kofi"

describe("Ko-fi webhook verification token", () => {
    test("accepts matching tokens and refuses missing, wrong and differing-length tokens", () => {
        expect(verifyKofiWebhookToken("configured-secret", "configured-secret")).toBe(true)
        expect(verifyKofiWebhookToken("wrong-secret", "configured-secret")).toBe(false)
        expect(verifyKofiWebhookToken("short", "configured-secret")).toBe(false)
        expect(verifyKofiWebhookToken("", "configured-secret")).toBe(false)
        expect(verifyKofiWebhookToken("configured-secret", "")).toBe(false)
        expect(verifyKofiWebhookToken("configured-secret", undefined)).toBe(false)
    })

    test("compares the verification token with crypto.timingSafeEqual", () => {
        const source = readFileSync(
            resolve(import.meta.dir, "../kofi.ts"),
            "utf8",
        )

        // Constant-time comparison over fixed-length digests so differing token
        // lengths cannot short-circuit.
        expect(source).toContain("createHash")
        expect(source).toContain("timingSafeEqual")
        expect(source).not.toMatch(/verification_token\s*[!=]==/)
        expect(source).not.toMatch(/provided\s*[!=]==\s*expected/)
    })
})
