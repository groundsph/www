import { materialiseWidgetSnapshots } from "./materialise"

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
    console.error("DATABASE_URL is required to materialise widget snapshots")
    process.exit(1)
}

try {
    const result = await materialiseWidgetSnapshots({ databaseUrl })
    console.log(
        `GroundsPH widget snapshots: ${result.snapshotsWritten} written for ${result.usersProcessed} users (valid until ${result.validUntil})`,
    )
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
}
