import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { Client } from "pg"

export function localDatabaseUrl(): string | null {
    const explicit = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
    if (explicit) return explicit

    const envPath = path.resolve(import.meta.dir, "../../../.env.local")
    if (!existsSync(envPath)) return null
    const raw = readFileSync(envPath, "utf8")
    const match = /^DATABASE_URL\s*=\s*"?([^"\n]+)"?/m.exec(raw)
    return match?.[1]?.trim() || null
}

export function isProductionDatabaseUrl(raw: string | null): boolean {
    if (!raw) return false
    try {
        const database = decodeURIComponent(new URL(raw).pathname.replace(/^\//, ""))
        return database === "groundsph"
    } catch {
        return false
    }
}

export async function reachableDatabaseUrl(): Promise<string | null> {
    const candidate = localDatabaseUrl()
    if (!candidate || isProductionDatabaseUrl(candidate)) return null
    const client = new Client({
        connectionString: candidate,
        connectionTimeoutMillis: 1500,
    })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}
