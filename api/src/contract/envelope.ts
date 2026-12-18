import type { ErrorDetails, PublicError } from "./errors"

export interface ErrorEnvelope {
    error: {
        code: string
        message: string
        details: ErrorDetails
        retryable: boolean
    }
    request_id: string
    server_time: string
}

export function buildErrorEnvelope(
    publicError: PublicError,
    requestId: string,
    serverTime: string,
): ErrorEnvelope {
    return {
        error: {
            code: publicError.code,
            message: publicError.message,
            details: publicError.details,
            retryable: publicError.retryable,
        },
        request_id: requestId,
        server_time: serverTime,
    }
}
