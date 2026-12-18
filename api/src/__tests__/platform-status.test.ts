import { describe, expect, test } from "bun:test"
import { createApp } from "../app"
import { reachableDatabaseUrl } from "./support"

const databaseUrl = await reachableDatabaseUrl()

interface StatusBody {
    status: string
    degraded: boolean
    components: {
        database: {
            status: string
            latency_ms: number | null
        }
    }
    maintenance: {
        active: boolean
        message: string | null
    }
    server_time: string
}

describe("platform status", () => {
    test("reports a degraded service when the database is unavailable", async () => {
        const app = createApp({
            databaseUrl: "postgres://nobody:nobody@127.0.0.1:1/unreachable",
        })
        const response = await app.handle(
            new Request("http://localhost/v1/platform/status"),
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("content-type")).toContain("application/json")
        const body = (await response.json()) as StatusBody
        expect(body.status).toBe("degraded")
        expect(body.degraded).toBe(true)
        expect(body.components.database.status).toBe("unavailable")
        expect(body.components.database.latency_ms).toBeNull()
        expect(body.maintenance.active).toBe(false)
        expect(Number.isNaN(Date.parse(body.server_time))).toBe(false)
    })

    test.skipIf(databaseUrl === null)(
        "reports an operational service when the database answers",
        async () => {
            const app = createApp({ databaseUrl: databaseUrl! })
            const response = await app.handle(
                new Request("http://localhost/v1/platform/status"),
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as StatusBody
            expect(body.status).toBe("operational")
            expect(body.degraded).toBe(false)
            expect(body.components.database.status).toBe("ok")
            expect(typeof body.components.database.latency_ms).toBe("number")
        },
    )
})
