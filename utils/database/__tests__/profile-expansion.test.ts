import { describe, expect, it } from "bun:test"
import { config } from "dotenv"
import path from "node:path"
import { Client } from "pg"
import {
    PROFILE_COLUMN_PAIRS,
    findProfileMismatches,
} from "@/utils/database/profile-expansion"

config({ path: path.join(process.cwd(), ".env.local"), quiet: true })

const rehearsalUrl = process.env.REHEARSAL_DATABASE_URL

describe("profile expansion column mapping", () => {
    it("maps display_name and avatar_url onto Better Auth's name and image", () => {
        const byUserColumn = new Map(
            PROFILE_COLUMN_PAIRS.map((pair) => [pair.userColumn, pair.profileColumn])
        )

        expect(byUserColumn.get("name")).toBe("display_name")
        expect(byUserColumn.get("image")).toBe("avatar_url")
    })

    it("never carries display_name or avatar_url as duplicate user columns", () => {
        const userColumns = PROFILE_COLUMN_PAIRS.map((pair) => pair.userColumn)

        expect(userColumns).not.toContain("display_name")
        expect(userColumns).not.toContain("displayName")
        expect(userColumns).not.toContain("avatar_url")
        expect(userColumns).not.toContain("avatarUrl")
    })

    it("reports a mismatch column by column", () => {
        expect(
            findProfileMismatches(
                { id: "u1", username: "alice", name: "Alice", image: null },
                { id: "u1", username: "alice", display_name: "Alice", avatar_url: "https://a" }
            )
        ).toEqual(["image"])
    })
})

if (rehearsalUrl) {
    describe("expanded profile columns on the rehearsal database", () => {
        it("matches every existing account's profile row column by column after backfill", async () => {
            const client = new Client({ connectionString: rehearsalUrl })
            await client.connect()
            try {
                const columns = PROFILE_COLUMN_PAIRS
                const selected = columns
                    .map(
                        (pair, index) =>
                            `u."${pair.userColumn}" as u_${index}, p."${pair.profileColumn}" as p_${index}`
                    )
                    .join(", ")
                const result = await client.query(
                    `select u.id, ${selected}
                     from "user" u
                     join profiles p on p.id = u.id
                     order by u.id`
                )
                const mismatches: Array<{ id: string; columns: string[] }> = []
                for (const row of result.rows) {
                    const userRow: Record<string, unknown> = { id: row.id }
                    const profileRow: Record<string, unknown> = { id: row.id }
                    columns.forEach((pair, index) => {
                        userRow[pair.userColumn] = row[`u_${index}`]
                        profileRow[pair.profileColumn] = row[`p_${index}`]
                    })
                    const differing = findProfileMismatches(userRow, profileRow)
                    if (differing.length > 0) {
                        mismatches.push({ id: row.id as string, columns: differing })
                    }
                }

                expect(result.rows.length).toBeGreaterThan(0)
                expect(mismatches).toEqual([])
            } finally {
                await client.end()
            }
        })
    })
}
