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
 * action, never through an endpoint.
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
