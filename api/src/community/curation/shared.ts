import { and, eq, sql } from "@/db"
import { cafes } from "@/db/schema"
import { failValidation } from "../../query"

export const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const PLACEHOLDER_THUMBNAIL = "placeholder"

export function isUuid(value: string): boolean {
    return UUID_PATTERN.test(value)
}

export function iso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

export function generateSlug(title: string, fallback: string): string {
    const base = title
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, "")
        .replace(/\s+/g, "-")
        .replace(/-+/g, "-")
        .substring(0, 50)
    return base || fallback
}

export function showsTestCafes(): boolean {
    return process.env.NODE_ENV === "development"
}

/**
 * The test-cafe visibility gate (ADR 0002), matching the System's
 * `publicCafeConditions()` for visitor-facing cafe reads.
 */
export function publicCafeConditions() {
    return [
        showsTestCafes() ? undefined : eq(cafes.isTest, false),
        eq(cafes.isPublished, true),
        eq(cafes.isActive, true),
    ].filter(Boolean)
}

export function requireNonEmptyString(
    value: unknown,
    field: string,
    options: { max?: number } = {},
): string {
    if (typeof value !== "string") {
        failValidation(field, `${field} is required.`)
    }
    const trimmed = value.trim()
    if (!trimmed) failValidation(field, `${field} is required.`)
    if (options.max !== undefined && trimmed.length > options.max) {
        failValidation(field, `${field} must be at most ${options.max} characters.`)
    }
    return trimmed
}

export function optionalString(
    value: unknown,
    field: string,
    options: { max?: number } = {},
): string | null | undefined {
    if (value === undefined) return undefined
    if (value === null) return null
    if (typeof value !== "string") {
        failValidation(field, `${field} must be a string.`)
    }
    if (options.max !== undefined && value.length > options.max) {
        failValidation(field, `${field} must be at most ${options.max} characters.`)
    }
    return value
}

export function optionalBoolean(value: unknown, field: string): boolean | undefined {
    if (value === undefined) return undefined
    if (typeof value !== "boolean") {
        failValidation(field, `${field} must be a boolean.`)
    }
    return value
}

export function createOptionalViewerResolver(
    resolveSession?: (request: Request) => Promise<unknown> | unknown,
): (request: Request) => Promise<string | null> {
    return async (request: Request) => {
        if (!resolveSession) return null
        try {
            const session = await resolveSession(request)
            if (!session || typeof session !== "object") return null
            const record = session as Record<string, unknown>
            const rawUser =
                record.user && typeof record.user === "object"
                    ? (record.user as Record<string, unknown>)
                    : null
            if (typeof record.userId === "string") return record.userId
            if (typeof rawUser?.id === "string") return rawUser.id
            if (typeof record.id === "string") return record.id
            return null
        } catch {
            return null
        }
    }
}

export function authorFromUserRow(
    row:
        | {
              id: string
              username: string | null
              name: string | null
              image: string | null
          }
        | null
        | undefined,
    fallbackId: string,
) {
    if (!row) {
        return {
            id: fallbackId,
            username: "unknown",
            display_name: "Unknown User",
            avatar_url: null,
            displayName: "Unknown User",
            avatarUrl: null,
        }
    }
    return {
        id: row.id,
        username: row.username ?? "",
        display_name: row.name ?? "",
        avatar_url: row.image,
        displayName: row.name ?? "",
        avatarUrl: row.image,
    }
}

export { and, eq, sql }
