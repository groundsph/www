import { afterAll, describe, expect, it } from "bun:test"
import { config } from "dotenv"
import { inArray } from "drizzle-orm"
import path from "node:path"

config({ path: path.join(process.cwd(), ".env.local"), quiet: true })

const hasDatabase = Boolean(process.env.DATABASE_URL)
const describeWithDatabase = hasDatabase ? describe : describe.skip

describeWithDatabase("searchCafesAndUsers private profile exclusion", () => {
    const term = `q13priv${Date.now()}`
    const emails = [
        `${term}.private@example.com`,
        `${term}.public.false@example.com`,
        `${term}.public.null@example.com`,
    ]

    afterAll(async () => {
        const { db } = await import("@/db")
        const { user } = await import("@/db/schema")
        await db.delete(user).where(inArray(user.email, emails))
    })

    it("excludes private profiles while returning matching public false and null profiles", async () => {
        const { db } = await import("@/db")
        const { user } = await import("@/db/schema")
        const { searchCafesAndUsers } = await import("../search")

        await db.insert(user).values([
            {
                name: `Private ${term}`,
                email: emails[0],
                username: `${term}_private`,
                isPrivate: true,
            },
            {
                name: `Public False ${term}`,
                email: emails[1],
                username: `${term}_public_false`,
                isPrivate: false,
            },
            {
                name: `Public Null ${term}`,
                email: emails[2],
                username: `${term}_public_null`,
                isPrivate: null,
            },
        ])

        const results = await searchCafesAndUsers(term)
        const userResults = results.filter((result) => result.type === "user")
        const usernames = userResults.map((result) => result.subtitle)

        expect(usernames).toContain(`@${term}_public_false`)
        expect(usernames).toContain(`@${term}_public_null`)
        expect(usernames).not.toContain(`@${term}_private`)
        expect(usernames).toHaveLength(2)
    }, 20000)
})
