import { db } from "@/db"
import { systemLogs } from "@/db/schema"

export interface AuditEntryInput {
    actorId: string
    action: string
    entityType: string
    entityId: string
    beforeValue?: unknown
    afterValue?: unknown
    metadata?: unknown
    userAgent?: string | null
}

/**
 * The audit log is written by the API as a side effect of a privileged
 * action, never through an endpoint. See owner/admin surface constraints.
 */
export function auditValues(entry: AuditEntryInput) {
    return {
        userId: entry.actorId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        beforeValue: entry.beforeValue ?? null,
        afterValue: entry.afterValue ?? null,
        userAgent: entry.userAgent ?? null,
        metadata: entry.metadata ?? null,
    }
}

export async function writeAuditEntry(entry: AuditEntryInput): Promise<void> {
    await db.insert(systemLogs).values(auditValues(entry))
}

export const ACCOUNT_DELETION_RETENTION_POLICY =
    "The account row is deleted immediately and its authentication sessions and credentials cascaded; " +
    "server-written audit entries naming the deletion are retained for accountability."
