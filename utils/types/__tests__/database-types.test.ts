import { describe, expect, it } from "bun:test"
import { readFileSync } from "fs"
import { join } from "path"

const source = readFileSync(
    join(process.cwd(), "utils", "types", "database.types.ts"),
    "utf-8"
)

describe("generated database type", () => {
    it("does not name the profile table as a referenced relation", () => {
        expect(source).not.toMatch(/referencedRelation:\s*"profiles"/)
    })

    it("describes the authentication user table instead of a separate profile table", () => {
        expect(source).not.toMatch(/^      profiles: \{$/m)
        expect(source).toMatch(/^      user: \{$/m)
    })
})
