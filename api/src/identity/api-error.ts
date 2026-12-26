/** A refusal from a Better Auth endpoint, matched by name: more than one copy of `better-call` can be installed. */
export function isAuthApiError(error: unknown): error is Error {
    return error instanceof Error && error.name === "APIError"
}
