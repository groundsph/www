import { describe, it, expect } from "bun:test"
import { getTableColumns } from "drizzle-orm"
import { user } from "@/db/schema/auth"

describe("user profile schema", () => {
    it("includes moderator regions column on the authentication user table", () => {
        const columns = getTableColumns(user)
        expect(Object.keys(columns)).toContain("moderatorRegions")
    })
})
