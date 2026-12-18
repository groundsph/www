import {
    InvalidCookieSignature,
    InvalidFileType,
    NotFoundError,
    ParseError,
    ValidationError,
} from "elysia"
import {
    getErrorCodeDefinition,
    isErrorCode,
    type ErrorCode,
} from "./error-codes"

export type ErrorDetails = Record<string, unknown>

export interface ApiErrorOptions {
    message?: string
    details?: ErrorDetails
    retryable?: boolean
    headers?: Record<string, string>
    retryAfterSeconds?: number
}

export class ApiError extends Error {
    readonly code: ErrorCode
    readonly status: number
    readonly details: ErrorDetails
    readonly retryable: boolean
    readonly headers: Record<string, string>

    constructor(code: ErrorCode, options: ApiErrorOptions = {}) {
        const definition = getErrorCodeDefinition(code)
        super(options.message ?? definition.message)
        this.name = "ApiError"
        this.code = code
        this.status = definition.status
        this.details = options.details ?? {}
        this.retryable = options.retryable ?? definition.retryable

        const headers: Record<string, string> = {}
        for (const [key, value] of Object.entries(options.headers ?? {})) {
            headers[key.toLowerCase()] = value
        }
        if (options.retryAfterSeconds !== undefined) {
            headers["retry-after"] = String(Math.max(0, Math.ceil(options.retryAfterSeconds)))
        }
        this.headers = headers
        Object.setPrototypeOf(this, ApiError.prototype)
    }
}

export interface PublicError {
    code: ErrorCode
    status: number
    message: string
    details: ErrorDetails
    retryable: boolean
    headers: Record<string, string>
}

export interface ResolvedError {
    publicError: PublicError
    shouldLog: boolean
}

function fromCode(code: ErrorCode): PublicError {
    const definition = getErrorCodeDefinition(code)
    return {
        code,
        status: definition.status,
        message: definition.message,
        details: {},
        retryable: definition.retryable,
        headers: {},
    }
}

function extractValidationIssues(
    error: ValidationError,
): Array<{ path: string; message: string }> {
    try {
        const all = error.all
        if (!Array.isArray(all)) return []
        return all.slice(0, 20).map((issue) => {
            const rawPath: unknown = issue.path
            let path = "root"
            if (typeof rawPath === "string" && rawPath.length > 0) {
                path = rawPath
            } else if (Array.isArray(rawPath) && rawPath.length > 0) {
                path = rawPath.map((part) => String(part)).join(".")
            }
            const rawMessage: unknown = issue.message ?? issue.summary
            const message =
                typeof rawMessage === "string" && rawMessage.length > 0
                    ? rawMessage.slice(0, 500)
                    : "Invalid value."
            return { path, message }
        })
    } catch {
        return []
    }
}

function mapFrameworkCode(code: string): ErrorCode | undefined {
    switch (code) {
        case "NOT_FOUND":
            return "not_found"
        case "PARSE":
            return "malformed_request"
        case "VALIDATION":
            return "validation_failed"
        case "INVALID_COOKIE_SIGNATURE":
            return "invalid_cookie"
        case "INVALID_FILE_TYPE":
            return "validation_failed"
        case "INTERNAL_SERVER_ERROR":
        case "UNKNOWN":
            return "internal_error"
        default:
            return isErrorCode(code) ? code : undefined
    }
}

export function resolveError(error: unknown): ResolvedError {
    if (error instanceof ApiError) {
        return {
            publicError: {
                code: error.code,
                status: error.status,
                message: error.message,
                details: error.details,
                retryable: error.retryable,
                headers: error.headers,
            },
            shouldLog: error.status >= 500,
        }
    }

    if (error instanceof ValidationError) {
        if (error.type === "response") {
            return {
                publicError: fromCode("response_schema_violation"),
                shouldLog: true,
            }
        }
        return {
            publicError: {
                ...fromCode("validation_failed"),
                details: { issues: extractValidationIssues(error) },
            },
            shouldLog: false,
        }
    }

    if (error instanceof ParseError) {
        return { publicError: fromCode("malformed_request"), shouldLog: false }
    }

    if (error instanceof NotFoundError) {
        return { publicError: fromCode("not_found"), shouldLog: false }
    }

    if (error instanceof InvalidCookieSignature) {
        return { publicError: fromCode("invalid_cookie"), shouldLog: false }
    }

    if (error instanceof InvalidFileType) {
        return {
            publicError: {
                ...fromCode("validation_failed"),
                details: {
                    issues: [
                        {
                            path: error.property,
                            message: error.message.slice(0, 500),
                        },
                    ],
                },
            },
            shouldLog: false,
        }
    }

    if (typeof error === "object" && error !== null && "code" in error) {
        const code = (error as { code?: unknown }).code
        if (typeof code === "string") {
            const mapped = mapFrameworkCode(code)
            if (mapped) {
                return {
                    publicError: fromCode(mapped),
                    shouldLog: mapped === "internal_error",
                }
            }
        }
    }

    return { publicError: fromCode("internal_error"), shouldLog: true }
}
