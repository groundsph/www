import { describe, it, expect } from "bun:test"
import { readFileSync } from "fs"
import { join } from "path"
import robots from "@/app/robots"

describe("robots.txt rules", () => {
    it("disallows the bare /auth path, not only /auth/", () => {
        const rules = robots().rules
        const primary = Array.isArray(rules) ? rules[0] : rules
        expect(primary.disallow).toContain("/auth")
    })

    it("keeps the private app surfaces disallowed", () => {
        const rules = robots().rules
        const primary = Array.isArray(rules) ? rules[0] : rules
        expect(primary.disallow).toContain("/api/")
        expect(primary.disallow).toContain("/manage/")
        expect(primary.disallow).toContain("/owner/")
    })
})

describe("auth page", () => {
    it("marks the sign-in page noindex as well", () => {
        const source = readFileSync(
            join(process.cwd(), "app", "auth", "page.tsx"),
            "utf-8",
        )
        expect(source).toMatch(/robots:\s*\{\s*index:\s*false/)
    })
})
