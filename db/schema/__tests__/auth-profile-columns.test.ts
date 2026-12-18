import { describe, expect, it } from "bun:test"
import { getTableColumns } from "drizzle-orm"
import { user } from "@/db/schema/auth"

describe("user profile columns", () => {
    const columns = Object.keys(getTableColumns(user))

    it("carries the profile columns on the authentication table", () => {
        for (const column of [
            "username",
            "bio",
            "isSupporter",
            "supportSince",
            "supporterExpiresAt",
            "totalContribution",
            "profileCompleted",
            "isPrivate",
            "passport",
            "stats",
            "moderatorRegions",
            "dietaryAllergens",
        ]) {
            expect(columns).toContain(column)
        }
    })

    it("does not carry the duplicated display-name or avatar columns", () => {
        expect(columns).not.toContain("displayName")
        expect(columns).not.toContain("avatarUrl")
    })
})
