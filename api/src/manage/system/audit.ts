import { createHash } from "node:crypto"
import { db } from "@/db"
import { systemLogs } from "@/db/schema"

export interface WriteAuditInput {
    userId: string
    action: string
    entityType: string
    entityId: string
    before?: unknown
    after?: unknown
    metadata?: Record<string, unknown> | null
    userAgent?: string | null
}

/**
 * Some privileged operations are not keyed by a UUID (feature flags and
 * leaderboard months, for example), while system_logs.entity_id is a UUID.
 * Derive a stable UUID from the natural key so repeated writes for the same
 * subject land on the same entity id.
 */
export function stableEntityId(seed: string): string {
    const hex = createHash("md5").update(seed).digest("hex")
    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        `4${hex.slice(13, 16)}`,
        `a${hex.slice(17, 20)}`,
        hex.slice(20, 32),
    ].join("-")
}

export async function writeAudit(input: WriteAuditInput): Promise<void> {
    try {
        await db.insert(systemLogs).values({
            userId: input.userId,
            action: input.action,
            entityType: input.entityType,
            entityId: input.entityId,
            beforeValue: (input.before ?? null) as Record<string, unknown> | null,
            afterValue: (input.after ?? null) as Record<string, unknown> | null,
            metadata: input.metadata ?? null,
            userAgent: input.userAgent ?? null,
        })
    } catch (error) {
        // An audit write must not roll back the privileged action it records.
        console.error("Failed to write system manage audit entry:", error)
    }
}
