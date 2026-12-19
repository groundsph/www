import { describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        // Never run fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query(
            "SELECT role, profile_completed, is_private, moderator_regions, username FROM \"user\" LIMIT 0",
        )
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
const { createApp } = await import("../../app")

const userId = randomUUID()
const session = {
    id: `session-${userId}`,
    userId,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    user: {
        id: userId,
        email: `${userId}@example.com`,
        name: "Guard Test",
        image: null,
    },
}

async function withClient<T>(url: string, fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: url })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end()
    }
}

describe("profile read from the database", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "a change to role, privacy or profile completion in the database takes effect on the next request",
        async () => {
            const url = liveDatabaseUrl!
            await withClient(url, async (client) => {
                await client.query(
                    `INSERT INTO "user"
                        (id, name, email, username, role, is_private, profile_completed, moderator_regions)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                    [
                        userId,
                        "Guard Test",
                        `${userId}@example.com`,
                        `guard_${userId.replace(/-/g, "").slice(-12)}`,
                        "user",
                        false,
                        false,
                        ["Metro Manila"],
                    ],
                )
            })

            try {
                const app = createApp({
                    allowedOrigins: ["https://grounds.ph"],
                    identity: {
                        resolveSession: async () => session,
                    },
                })
                app.get(
                    "/test/db-profile",
                    ({ viewer }) => ({
                        role: viewer?.role ?? null,
                        isPrivate: viewer?.isPrivate ?? null,
                        profileCompleted: viewer?.profileCompleted ?? null,
                        regions: viewer?.moderatorRegions ?? null,
                    }),
                    { auth: "session" },
                )
                app.get(
                    "/test/db-staff/:region",
                    ({ params }) => ({ region: params.region }),
                    {
                        auth: {
                            staff: true,
                            region: ({ params }) => params.region,
                        },
                    },
                )

                const before = await app.handle(new Request("http://localhost/test/db-profile"))
                expect(before.status).toBe(200)
                expect(await before.json()).toEqual({
                    role: "user",
                    isPrivate: false,
                    profileCompleted: false,
                    regions: ["Metro Manila"],
                })
                const staffBefore = await app.handle(
                    new Request("http://localhost/test/db-staff/Cebu"),
                )
                expect(staffBefore.status).toBe(403)

                await withClient(url, async (client) => {
                    await client.query(
                        `UPDATE "user"
                            SET role = $2, is_private = $3, profile_completed = $4, moderator_regions = $5
                          WHERE id = $1`,
                        [userId, "moderator", true, true, ["Metro Manila"]],
                    )
                })

                const after = await app.handle(new Request("http://localhost/test/db-profile"))
                expect(after.status).toBe(200)
                expect(await after.json()).toEqual({
                    role: "moderator",
                    isPrivate: true,
                    profileCompleted: true,
                    regions: ["Metro Manila"],
                })

                const staffAfter = await app.handle(
                    new Request("http://localhost/test/db-staff/Cebu"),
                )
                expect(staffAfter.status).toBe(404)
            } finally {
                await withClient(url, async (client) => {
                    await client.query("DELETE FROM \"user\" WHERE id = $1", [userId])
                })
            }
        },
        15_000,
    )
})
