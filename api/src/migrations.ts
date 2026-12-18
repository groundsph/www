import { resolve } from "node:path"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Client } from "pg"

export const MIGRATION_LOCK_KEY = 2026121128

export const DEFAULT_MIGRATIONS_FOLDER = resolve(
    import.meta.dir,
    "../../drizzle/migrations"
)

export interface RunMigrationsOptions {
    databaseUrl: string
    migrationsFolder?: string
    lockKey?: number
}

export async function runMigrations({
    databaseUrl,
    migrationsFolder = DEFAULT_MIGRATIONS_FOLDER,
    lockKey = MIGRATION_LOCK_KEY,
}: RunMigrationsOptions): Promise<void> {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    let acquired = false
    try {
        await client.query("SELECT pg_advisory_lock($1::bigint)", [lockKey])
        acquired = true
        const db = drizzle(client)
        await migrate(db, { migrationsFolder })
    } finally {
        if (acquired) {
            await client
                .query("SELECT pg_advisory_unlock($1::bigint)", [lockKey])
                .catch(() => {})
        }
        await client.end().catch(() => {})
    }
}
