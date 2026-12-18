import { Elysia } from "elysia"
import { Client } from "pg"

export const READINESS_TIMEOUT_MS = 2000

async function databaseIsReachable(): Promise<boolean> {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) return false

    const client = new Client({
        connectionString,
        connectionTimeoutMillis: READINESS_TIMEOUT_MS,
        query_timeout: READINESS_TIMEOUT_MS,
    })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return true
    } catch {
        return false
    } finally {
        await client.end().catch(() => {})
    }
}

export function createApp() {
    return new Elysia({ systemRouter: false })
        .get("/healthz", () => ({ status: "ok" }))
        .get("/readyz", async ({ set }) => {
            if (!(await databaseIsReachable())) {
                set.status = 503
                return { status: "unavailable" }
            }
            return { status: "ready" }
        })
}

export const app = createApp()
