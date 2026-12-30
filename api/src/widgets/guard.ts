const WIDGET_GUARD_KEY = "__widget_guard"

export interface WidgetSnapshotGuard {
    activity_ids?: string[]
}

function isGuardRecord(value: unknown): value is WidgetSnapshotGuard {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function activityGuard(
    items: readonly { id?: string }[],
): WidgetSnapshotGuard | undefined {
    const ids: string[] = []
    for (const item of items) {
        if (typeof item.id !== "string" || item.id.length === 0) return undefined
        ids.push(item.id)
    }
    return { activity_ids: ids }
}

export function splitWidgetGuard(
    payload: Record<string, unknown>,
): {
    payload: Record<string, unknown>
    guard: WidgetSnapshotGuard | undefined
} {
    const raw = payload[WIDGET_GUARD_KEY]
    if (raw === undefined) return { payload, guard: undefined }
    const { [WIDGET_GUARD_KEY]: _ignored, ...publicPayload } = payload
    return {
        payload: publicPayload,
        guard: isGuardRecord(raw) ? raw : undefined,
    }
}

export function withWidgetGuard(
    payload: Record<string, unknown>,
    guard: WidgetSnapshotGuard | undefined,
): Record<string, unknown> {
    if (guard === undefined) return payload
    return { ...payload, [WIDGET_GUARD_KEY]: guard }
}
