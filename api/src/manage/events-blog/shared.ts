import { db, eq } from "@/db"
import { cafes, notifications, systemLogs } from "@/db/schema"
import { ApiError } from "../../contract/errors"

export const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function failValidation(field: string, message: string): never {
    throw new ApiError("validation_failed", {
        details: { issues: [{ path: field, message }] },
    })
}

export function asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

export function requireUuidParam(value: string | undefined, field = "id"): string {
    if (!value || !UUID_PATTERN.test(value)) {
        throw new ApiError("not_found")
    }
    return value
}

export function requireUuidField(value: unknown, field: string): string {
    if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
        failValidation(field, `${field} must be a UUID.`)
    }
    return value
}

export function parseDateField(value: unknown, field: string): Date {
    if (typeof value !== "string" || value.trim() === "") {
        failValidation(field, `${field} must be an ISO-8601 date-time.`)
    }
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) {
        failValidation(field, `${field} must be an ISO-8601 date-time.`)
    }
    return parsed
}

export function parseNullableDateField(value: unknown, field: string): Date | null {
    if (value === null || value === "") return null
    return parseDateField(value, field)
}

export function parseOptionalString(
    value: unknown,
    field: string,
): string | null | undefined {
    if (value === undefined) return undefined
    if (value === null) return null
    if (typeof value !== "string") {
        failValidation(field, `${field} must be a string.`)
    }
    return value
}

export function parseOptionalBoolean(
    value: unknown,
    field: string,
): boolean | undefined {
    if (value === undefined) return undefined
    if (typeof value !== "boolean") {
        failValidation(field, `${field} must be true or false.`)
    }
    return value
}

export function parsePagination(
    query: Record<string, unknown>,
    defaults: { pageSize?: number } = {},
): { page: number; pageSize: number; offset: number } {
    const rawPage = query.page
    let page = 1
    if (rawPage !== undefined && rawPage !== "") {
        const parsed = Number(rawPage)
        if (!Number.isInteger(parsed) || parsed < 1) {
            failValidation("page", "page must be a positive integer.")
        }
        page = parsed
    }

    const rawSize = query.page_size ?? query.limit ?? query.pageSize
    let pageSize = defaults.pageSize ?? 20
    if (rawSize !== undefined && rawSize !== "") {
        const parsed = Number(rawSize)
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
            failValidation("page_size", "page_size must be an integer between 1 and 100.")
        }
        pageSize = parsed
    }

    return { page, pageSize, offset: (page - 1) * pageSize }
}

/**
 * A Test cafe is invisible outside development builds, so no managed content
 * may be attached to one (ADR 0002). Unknown cafe ids fail the same way.
 */
export async function assertAssignableCafe(cafeId: string | null): Promise<void> {
    if (cafeId === null) return
    if (!UUID_PATTERN.test(cafeId)) {
        failValidation("cafe_id", "That cafe is not available.")
    }
    const [cafe] = await db
        .select({ id: cafes.id, isTest: cafes.isTest })
        .from(cafes)
        .where(eq(cafes.id, cafeId))
        .limit(1)
    if (!cafe) {
        failValidation("cafe_id", "That cafe is not available.")
    }
    if (cafe.isTest && process.env.NODE_ENV !== "development") {
        failValidation("cafe_id", "That cafe is not available.")
    }
}

export interface WriteSystemLogInput {
    userId: string
    action: string
    entityType: string
    entityId: string
    beforeValue?: Record<string, unknown> | null
    afterValue?: Record<string, unknown> | null
    metadata?: Record<string, unknown> | null
}

export async function writeSystemLog(input: WriteSystemLogInput): Promise<void> {
    await db.insert(systemLogs).values({
        userId: input.userId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        beforeValue: input.beforeValue ?? null,
        afterValue: input.afterValue ?? null,
        metadata: input.metadata ?? null,
    })
}

export interface CreateNotificationInput {
    userId: string
    type: string
    title: string
    message: string
    data?: Record<string, unknown> | null
}

export async function createNotification(input: CreateNotificationInput): Promise<void> {
    await db.insert(notifications).values({
        userId: input.userId,
        type: input.type,
        title: input.title,
        message: input.message,
        data: input.data ?? null,
        read: false,
    })
}
