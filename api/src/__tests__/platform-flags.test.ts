import { afterAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { createApp } from "../app"
import { reachableDatabaseUrl } from "./support"

const databaseUrl = await reachableDatabaseUrl()

describe("platform flags", () => {
    const createdKeys: string[] = []

    afterAll(async () => {
        if (!databaseUrl || createdKeys.length === 0) return
        const client = new Client({ connectionString: databaseUrl })
        await client.connect()
        try {
            for (const key of createdKeys) {
                await client.query("DELETE FROM feature_flags WHERE key = $1", [key])
            }
        } finally {
            await client.end()
        }
    })

    test.skipIf(databaseUrl === null)(
        "flags are readable without a session and vary by build",
        async () => {
            const key = `test_build_flag_${process.pid}_${randomUUID().slice(0, 8)}`
            createdKeys.push(key)

            const client = new Client({ connectionString: databaseUrl! })
            await client.connect()
            try {
                await client.query(
                    `INSERT INTO feature_flags (key, enabled, platform, min_version, rollout_pct)
                     VALUES ($1, true, 'ios', '2.0.0', 100)`,
                    [key],
                )
            } finally {
                await client.end()
            }

            const app = createApp({ databaseUrl: databaseUrl! })

            const oldBuild = await app.handle(
                new Request("http://localhost/v1/platform/flags", {
                    headers: {
                        "x-app-version": "1.5.0",
                        "x-platform": "ios",
                    },
                }),
            )
            expect(oldBuild.status).toBe(200)
            const oldBody = (await oldBuild.json()) as {
                flags: Record<string, boolean>
            }
            expect(oldBody.flags[key]).toBe(false)

            const newBuild = await app.handle(
                new Request("http://localhost/v1/platform/flags", {
                    headers: {
                        "x-app-version": "2.1.0",
                        "x-platform": "ios",
                    },
                }),
            )
            expect(newBuild.status).toBe(200)
            const newBody = (await newBuild.json()) as {
                flags: Record<string, boolean>
            }
            expect(newBody.flags[key]).toBe(true)

            const otherPlatform = await app.handle(
                new Request("http://localhost/v1/platform/flags", {
                    headers: {
                        "x-app-version": "2.1.0",
                        "x-platform": "android",
                    },
                }),
            )
            const otherBody = (await otherPlatform.json()) as {
                flags: Record<string, boolean>
            }
            expect(otherBody.flags[key]).toBe(false)
        },
    )

    test.skipIf(databaseUrl === null)(
        "a disabled flag is reported off without a session",
        async () => {
            const key = `test_disabled_flag_${process.pid}_${randomUUID().slice(0, 8)}`
            createdKeys.push(key)

            const client = new Client({ connectionString: databaseUrl! })
            await client.connect()
            try {
                await client.query(
                    "INSERT INTO feature_flags (key, enabled) VALUES ($1, false)",
                    [key],
                )
            } finally {
                await client.end()
            }

            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request("http://localhost/v1/platform/flags"),
            )
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                flags: Record<string, boolean>
            }
            expect(body.flags[key]).toBe(false)
        },
    )
})
