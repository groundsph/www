import { afterAll, describe, expect, test } from "bun:test"
import { Client } from "pg"
import {
    formatDifferentialReport,
    runDifferential,
    runReadOperation,
    runWriteOperation,
} from "../harness"
import type { DifferentialContext, DifferentialOperation } from "../types"

const rehearsalUrl =
    process.env.REHEARSAL_DATABASE_URL ??
    "postgresql://localhost:5432/groundsph_rehearsal"

async function rehearsalClient(): Promise<Client | null> {
    const client = new Client({
        connectionString: rehearsalUrl,
        connectionTimeoutMillis: 1000,
    })
    try {
        await client.connect()
        return client
    } catch {
        await client.end().catch(() => {})
        return null
    }
}

const sharedClient = await rehearsalClient()
if (sharedClient) {
    await sharedClient.query(`
        create temp table if not exists differential_write_probe (
            id text primary key,
            value text not null
        )
    `)
}

afterAll(async () => {
    await sharedClient?.end().catch(() => {})
})

function contextFor(client: Client | null): DifferentialContext {
    return {
        databaseUrl: rehearsalUrl,
        apiBaseUrl: "http://127.0.0.1:3001",
        systemBaseUrl: "http://127.0.0.1:3000",
        fetch: globalThis.fetch,
        query: async <T = Record<string, unknown>>(
            sql: string,
            params?: unknown[],
        ): Promise<T[]> => {
            if (!client) throw new Error("no test database")
            const result = await client.query(sql, params)
            return result.rows as T[]
        },
    }
}

const target = {
    database: "groundsph_rehearsal",
    serverVersion: "test",
}

describe("read differential", () => {
    test("equivalent results pass even when object key order differs", async () => {
        const outcome = await runReadOperation(
            {
                name: "cafe-detail",
                kind: "read",
                input: { slug: "kape" },
                system: async () => ({
                    cafe: { id: "1", price_level: "mid" },
                    tags: ["wifi", "sockets"],
                }),
                api: async () => ({
                    cafe: { price_level: "mid", id: "1" },
                    tags: ["wifi", "sockets"],
                }),
            },
            contextFor(null),
        )

        expect(outcome.status).toBe("pass")
        expect(outcome.differences).toEqual([])
    })

    test("a deliberate divergence is reported with the path and both values", async () => {
        const outcome = await runReadOperation(
            {
                name: "cafe-detail",
                kind: "read",
                input: { slug: "kape" },
                system: async () => ({
                    cafe: { id: "1", price_level: "mid" },
                }),
                api: async () => ({
                    cafe: { id: "1", price_level: "high" },
                }),
            },
            contextFor(null),
        )

        expect(outcome.status).toBe("fail")
        expect(outcome.differences).toHaveLength(1)
        expect(outcome.differences[0]?.path).toBe("cafe.price_level")
        expect(outcome.differences[0]?.systemFormatted).toBe('"mid"')
        expect(outcome.differences[0]?.apiFormatted).toBe('"high"')
    })

    test("an implementation that throws is reported as an error, not swallowed", async () => {
        const outcome = await runReadOperation(
            {
                name: "broken-read",
                kind: "read",
                input: {},
                system: async () => ({ ok: true }),
                api: async () => {
                    throw new Error("api exploded")
                },
            },
            contextFor(null),
        )

        expect(outcome.status).toBe("error")
        expect(outcome.error).toContain("api exploded")
    })
})

describe("write differential against the restored copy", () => {
    const writeOperation = (
        apiValue = "alpha",
    ): DifferentialOperation => ({
        name: "probe-write",
        kind: "write",
        input: { id: "probe-1", value: "alpha" },
        reset: async (ctx) => {
            await ctx.query("delete from differential_write_probe")
        },
        system: async (input, ctx) => {
            const value = input as { id: string; value: string }
            await ctx.query(
                "insert into differential_write_probe (id, value) values ($1, $2)",
                [value.id, value.value],
            )
            return { stored: true }
        },
        api: async (input, ctx) => {
            const value = input as { id: string; value: string }
            await ctx.query(
                "insert into differential_write_probe (id, value) values ($1, $2)",
                [value.id, apiValue],
            )
            return { stored: true }
        },
        readStoredState: async (_input, ctx) =>
            ctx.query("select id, value from differential_write_probe order by id"),
    })

    test.skipIf(sharedClient === null)(
        "both implementations leave equivalent stored state",
        async () => {
            const client = sharedClient!
            const outcome = await runWriteOperation(
                writeOperation(),
                contextFor(client),
            )

            expect(outcome.status).toBe("pass")
            expect(outcome.differences).toEqual([])
            expect(outcome.systemStoredState).toEqual([
                { id: "probe-1", value: "alpha" },
            ])
            expect(outcome.apiStoredState).toEqual([
                { id: "probe-1", value: "alpha" },
            ])
            const remaining = await client.query(
                "select count(*)::int as count from differential_write_probe",
            )
            expect(remaining.rows[0]?.count).toBe(0)
        },
    )

    test.skipIf(sharedClient === null)(
        "divergent stored state fails and resets afterwards",
        async () => {
            const client = sharedClient!
            const outcome = await runWriteOperation(
                writeOperation("beta"),
                contextFor(client),
            )

            expect(outcome.status).toBe("fail")
            expect(outcome.differences.length).toBeGreaterThan(0)
            expect(outcome.differences[0]?.path).toBe("0.value")
            expect(outcome.differences[0]?.systemFormatted).toBe('"alpha"')
            expect(outcome.differences[0]?.apiFormatted).toBe('"beta"')
            const remaining = await client.query(
                "select count(*)::int as count from differential_write_probe",
            )
            expect(remaining.rows[0]?.count).toBe(0)
        },
    )
})

describe("differential report", () => {
    test("a run reports failure and names the invocation when any operation diverges", async () => {
        const run = await runDifferential({
            invocation: "bun run differential --operations test.ts",
            target,
            context: contextFor(null),
            operations: [
                {
                    name: "divergent-read",
                    kind: "read",
                    input: {},
                    system: async () => ({ value: 1 }),
                    api: async () => ({ value: 2 }),
                },
            ],
        })

        expect(run.ok).toBe(false)
        expect(run.operationCount).toBe(1)
        const report = formatDifferentialReport(run)
        expect(report).toContain("Result: **FAIL**")
        expect(report).toContain("bun run differential --operations test.ts")
        expect(report).toContain("divergent-read")
        expect(report).toContain("$.value")
    })
})
