import { describe, expect, setSystemTime, spyOn, test } from "bun:test"
import { signVisitorAddress } from "@/utils/auth/visitor-address"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
const { rewriteAuthRequestForBetterAuth } = await import("../handler")

const rewrite = (visitor?: string) =>
    rewriteAuthRequestForBetterAuth(
        new Request("http://api.test/get-session", {
            headers: visitor ? { "x-grounds-visitor": visitor } : {},
        }),
    )

describe("x-grounds-visitor that does not verify", () => {
    test("is warned about once a minute, without its value", () => {
        const warned = spyOn(console, "warn").mockImplementation(() => {})
        const forged = `203.0.113.4|${Date.now()}|deadbeef`
        try {
            rewrite()
            rewrite(signVisitorAddress("203.0.113.4"))
            expect(warned).not.toHaveBeenCalled()

            rewrite(forged)
            rewrite(forged)
            expect(warned).toHaveBeenCalledTimes(1)
            expect(JSON.stringify(warned.mock.calls)).not.toContain("203.0.113.4")
            expect(JSON.stringify(warned.mock.calls)).not.toContain("deadbeef")

            setSystemTime(Date.now() + 60_000)
            rewrite(forged)
            expect(warned).toHaveBeenCalledTimes(2)
        } finally {
            setSystemTime()
            warned.mockRestore()
        }
    })
})
