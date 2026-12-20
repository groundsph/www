import { DEFAULT_MIGRATIONS_FOLDER, runMigrations } from "./migrations"

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
    console.error("DATABASE_URL is required to run migrations")
    process.exit(1)
}

const migrationsFolder = process.env.MIGRATIONS_DIR || DEFAULT_MIGRATIONS_FOLDER

try {
    const result = await runMigrations({ databaseUrl, migrationsFolder })
    console.log(
        `GroundsPH API migrations from ${migrationsFolder}: ${result.applied} applied, ${result.reconciled} already present`
    )
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
}
