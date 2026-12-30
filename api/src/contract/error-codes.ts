export interface ErrorCodeDefinition {
    readonly status: number
    readonly retryable: boolean
    readonly message: string
}

export const ERROR_CODE_DEFINITIONS = {
    malformed_request: {
        status: 400,
        retryable: false,
        message: "The request could not be parsed.",
    },
    invalid_cookie: {
        status: 400,
        retryable: false,
        message: "The request cookie is invalid.",
    },
    unauthenticated: {
        status: 401,
        retryable: false,
        message: "Authentication is required.",
    },
    token_expired: {
        status: 401,
        retryable: false,
        message: "The access token has expired. Refresh it and try again.",
    },
    session_ended: {
        status: 401,
        retryable: false,
        message: "The session has ended. Sign in again.",
    },
    forbidden: {
        status: 403,
        retryable: false,
        message: "You do not have permission to perform this action.",
    },
    purchase_belongs_to_another_account: {
        status: 403,
        retryable: false,
        message: "This purchase belongs to another account.",
    },
    reauthentication_required: {
        status: 403,
        retryable: false,
        message: "Re-authenticate before performing this action.",
    },
    not_found: {
        status: 404,
        retryable: false,
        message: "The requested resource was not found.",
    },
    conflict: {
        status: 409,
        retryable: false,
        message: "The resource changed since it was read.",
    },
    payload_too_large: {
        status: 413,
        retryable: false,
        message: "The request payload is too large.",
    },
    validation_failed: {
        status: 422,
        retryable: false,
        message: "Request validation failed.",
    },
    last_sign_in_method: {
        status: 409,
        retryable: false,
        message: "Add another way to sign in before removing your only one.",
    },
    duplicate_notification: {
        status: 409,
        retryable: false,
        message: "This notification has already been processed.",
    },
    app_version_unsupported: {
        status: 426,
        retryable: false,
        message: "This app version is no longer supported. Please update to continue.",
    },
    rate_limited: {
        status: 429,
        retryable: true,
        message: "Too many requests. Try again later.",
    },
    quota_exhausted: {
        status: 429,
        retryable: true,
        message: "You have used your allowance for this window.",
    },
    service_unavailable: {
        status: 503,
        retryable: true,
        message: "The service is temporarily unavailable.",
    },
    internal_error: {
        status: 500,
        retryable: true,
        message: "An unexpected error occurred.",
    },
    response_schema_violation: {
        status: 500,
        retryable: false,
        message: "The server produced an invalid response.",
    },
} as const satisfies Record<string, ErrorCodeDefinition>

export type ErrorCode = keyof typeof ERROR_CODE_DEFINITIONS

export interface PublishedErrorCode {
    code: ErrorCode
    status: number
    retryable: boolean
    message: string
}

export function getErrorCodeDefinition(code: ErrorCode): ErrorCodeDefinition {
    return ERROR_CODE_DEFINITIONS[code]
}

export function isErrorCode(value: unknown): value is ErrorCode {
    return typeof value === "string" && Object.hasOwn(ERROR_CODE_DEFINITIONS, value)
}

export function listErrorCodes(): PublishedErrorCode[] {
    return (Object.keys(ERROR_CODE_DEFINITIONS) as ErrorCode[]).map((code) => {
        const definition = ERROR_CODE_DEFINITIONS[code]
        return {
            code,
            status: definition.status,
            retryable: definition.retryable,
            message: definition.message,
        }
    })
}
