import { describe, expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { verifyBuyMeACoffeeSignature } from "../buymeacoffee"

const SECRET = "test-bmc-signing-secret"

function sign(rawBody: string, secret = SECRET): string {
    return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")
}

describe("Buy Me a Coffee webhook signature verification", () => {
    test("accepts a matching HMAC-SHA256 signature and refuses wrong, missing and malformed ones", () => {
        const rawBody = JSON.stringify({ event_id: 1, type: "donation.created" })
        const signature = sign(rawBody)
        expect(verifyBuyMeACoffeeSignature(rawBody, signature, SECRET)).toBe(true)
        expect(verifyBuyMeACoffeeSignature(rawBody, signature.toUpperCase(), SECRET)).toBe(true)
        expect(verifyBuyMeACoffeeSignature(rawBody, sign(rawBody, "other-secret"), SECRET)).toBe(false)
        expect(verifyBuyMeACoffeeSignature(rawBody, "", SECRET)).toBe(false)
        expect(verifyBuyMeACoffeeSignature(rawBody, "short", SECRET)).toBe(false)
        expect(verifyBuyMeACoffeeSignature(rawBody, undefined, SECRET)).toBe(false)
        expect(verifyBuyMeACoffeeSignature(rawBody, signature, "")).toBe(false)
        expect(verifyBuyMeACoffeeSignature(rawBody, signature, undefined)).toBe(false)
        expect(verifyBuyMeACoffeeSignature(rawBody + " ", signature, SECRET)).toBe(false)
    })

    test("compares the raw-body HMAC in constant time", () => {
        const source = readFileSync(
            resolve(import.meta.dir, "../buymeacoffee.ts"),
            "utf8",
        )
        expect(source).toContain("createHmac(\"sha256\"")
        expect(source).toContain("timingSafeEqual")
        expect(source).toContain(".update(rawBody")
        expect(source).not.toMatch(/signature\s*[!=]==\s*expected/)
        expect(source).not.toMatch(/expected\s*[!=]==\s*provided/)
    })

    test("the Ko-fi inbound module, tests and token reads are gone", () => {
        const inboundDir = resolve(import.meta.dir, "..")
        expect(existsSync(resolve(inboundDir, "kofi.ts"))).toBe(false)
        expect(existsSync(resolve(inboundDir, "__tests__/kofi-token.test.ts"))).toBe(false)
        expect(existsSync(resolve(inboundDir, "__tests__/kofi-webhook.test.ts"))).toBe(false)

        const apiSourceDir = resolve(import.meta.dir, "../..")
        const forbidden = "KOFI_" + "WEBHOOK_VERIFICATION_TOKEN"
        const offenders: string[] = []
        const walk = (dir: string) => {
            for (const entry of new Bun.Glob("**/*.ts").scanSync({ cwd: dir })) {
                const filePath = resolve(dir, entry)
                if (filePath.endsWith("buymeacoffee-signature.test.ts")) continue
                if (readFileSync(filePath, "utf8").includes(forbidden)) {
                    offenders.push(entry)
                }
            }
        }
        walk(apiSourceDir)
        expect(offenders).toEqual([])
    })

    test("OpenAPI advertises the Buy Me a Coffee route and no Ko-fi route", () => {
        const document = JSON.parse(
            readFileSync(resolve(import.meta.dir, "../../../openapi.json"), "utf8"),
        ) as { paths: Record<string, Record<string, unknown>> }
        expect(document.paths["/v1/inbound/webhooks/buymeacoffee"]?.post).toBeDefined()
        expect(document.paths["/v1/inbound/webhooks/kofi"]).toBeUndefined()
    })
})
