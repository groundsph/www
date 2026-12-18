import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { config } from "dotenv"
import path from "node:path"
import { Client } from "pg"
import { type BetterAuthOptions, betterAuth } from "better-auth"
import { PROFILE_COLUMN_PAIRS, findProfileMismatches } from "@/utils/database/profile-expansion"

config({ path: path.join(process.cwd(), ".env.local"), quiet: true })

const rehearsalUrl = process.env.REHEARSAL_DATABASE_URL

if (rehearsalUrl) {
    describe("authentication create hook on the rehearsal database", () => {
        let client: Client
        let auth: ReturnType<typeof betterAuth>
        let createdUserId: string | null = null

        beforeAll(async () => {
            process.env.DATABASE_URL = rehearsalUrl
            process.env.BETTER_AUTH_SECRET =
                process.env.BETTER_AUTH_SECRET ?? "test-secret-at-least-32-characters-long"
            process.env.BETTER_AUTH_URL =
                process.env.BETTER_AUTH_URL ?? "https://localhost:3000"
            process.env.NEXT_PUBLIC_APP_URL =
                process.env.NEXT_PUBLIC_APP_URL ?? "https://localhost:3000"

            const { authConfig } = await import("@/lib/auth-config")
            auth = betterAuth(authConfig as BetterAuthOptions)
            client = new Client({ connectionString: rehearsalUrl })
            await client.connect()
        })

        afterAll(async () => {
            if (createdUserId) {
                await client.query(`delete from "user" where id = $1`, [createdUserId])
            }
            await client.end()
        })

        it("populates the new account's profile columns and still creates the profile row", async () => {
            const suffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`
            const email = `ticket07.${suffix}@example.com`
            const response = await auth.api.signUpEmail({
                body: {
                    email,
                    password: "Password123!",
                    name: "Create Hook",
                },
                asResponse: true,
            })
            expect(response.status).toBe(200)
            const body = (await response.json()) as { user: { id: string } }
            createdUserId = body.user.id

            const userResult = await client.query(
                `select ${PROFILE_COLUMN_PAIRS.map((pair) => `"${pair.userColumn}"`).join(", ")}
                 from "user" where id = $1`,
                [createdUserId]
            )
            const profileResult = await client.query(
                `select ${PROFILE_COLUMN_PAIRS.map((pair) => `"${pair.profileColumn}"`).join(", ")}
                 from profiles where id = $1`,
                [createdUserId]
            )

            expect(userResult.rowCount).toBe(1)
            expect(profileResult.rowCount).toBe(1)

            const userRow = userResult.rows[0] as Record<string, unknown>
            const profileRow = profileResult.rows[0] as Record<string, unknown>

            const expectedUsername = email.split("@")[0].replace(/[^a-zA-Z0-9_]/g, "")
            expect(typeof userRow.username).toBe("string")
            expect((userRow.username as string).length).toBeGreaterThan(0)
            expect(userRow.username).toBe(expectedUsername)
            expect(userRow.is_supporter).toBe(false)
            expect(userRow.total_contribution).toBe(0)
            expect(userRow.profile_completed).toBe(false)
            expect(userRow.is_private).toBe(false)
            expect(userRow.passport).toMatchObject({
                visited_ids: [],
                favorite_ids: [],
                wishlist_ids: [],
                favorite_region: "",
            })
            expect(userRow.stats).toMatchObject({
                scout_rank: "novice",
                activity_points: 0,
                total_photos: 0,
                total_reviews: 0,
                total_scouted: 0,
            })
            expect(profileRow.username).toBe(userRow.username)
            expect(findProfileMismatches(userRow, profileRow)).toEqual([])
        })
    })
}
