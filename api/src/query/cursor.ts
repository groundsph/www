import { failValidation } from "./validation"

export type SortDirection = "asc" | "desc"

export type CursorValue = string | number | boolean

export interface DecodedCursor {
    readonly sort: string
    readonly direction: SortDirection
    readonly value: CursorValue
    readonly id: string | number
    readonly binding?: string
}

interface CursorPayload {
    readonly s: string
    readonly d: SortDirection
    readonly v: CursorValue
    readonly i: string | number
    readonly b?: string
}

const CURSOR_PATTERN = /^[A-Za-z0-9_-]+$/
const MAX_CURSOR_LENGTH = 2048

function isCursorValue(value: unknown): value is CursorValue {
    if (typeof value === "string") return true
    if (typeof value === "boolean") return true
    return typeof value === "number" && Number.isFinite(value)
}

export function encodeCursor(cursor: DecodedCursor): string {
    const payload: CursorPayload = {
        s: cursor.sort,
        d: cursor.direction,
        v: cursor.value,
        i: cursor.id,
        ...(cursor.binding !== undefined ? { b: cursor.binding } : {}),
    }
    return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
}

export function decodeCursor(raw: string): DecodedCursor {
    if (
        typeof raw !== "string" ||
        raw.length === 0 ||
        raw.length > MAX_CURSOR_LENGTH ||
        !CURSOR_PATTERN.test(raw)
    ) {
        failValidation("cursor", "Cursor is malformed.")
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"))
    } catch {
        failValidation("cursor", "Cursor is malformed.")
    }

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        failValidation("cursor", "Cursor is malformed.")
    }

    const payload = parsed as Record<string, unknown>
    if (typeof payload.s !== "string" || payload.s.length === 0) {
        failValidation("cursor", "Cursor is malformed.")
    }
    if (payload.d !== "asc" && payload.d !== "desc") {
        failValidation("cursor", "Cursor is malformed.")
    }
    if (!isCursorValue(payload.v)) {
        failValidation("cursor", "Cursor is malformed.")
    }
    const isValidId =
        (typeof payload.i === "string" && payload.i.length > 0) ||
        (typeof payload.i === "number" && Number.isFinite(payload.i))
    if (!isValidId) {
        failValidation("cursor", "Cursor is malformed.")
    }
    if (
        payload.b !== undefined &&
        (typeof payload.b !== "string" || payload.b.length === 0)
    ) {
        failValidation("cursor", "Cursor is malformed.")
    }

    return {
        sort: payload.s,
        direction: payload.d,
        value: payload.v,
        id: payload.i as string | number,
        ...(typeof payload.b === "string" ? { binding: payload.b } : {}),
    }
}
