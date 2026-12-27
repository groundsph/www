const CANCELLED = ["access_denied", "user_cancelled_authorize"]

/** A plain message for the `error` a provider round trip comes back with. */
export function describeProviderError(error: string, action: "signin" | "connect"): string {
    if (CANCELLED.includes(error)) {
        return action === "signin"
            ? "Sign-in was cancelled."
            : "Connection cancelled. No account was added."
    }
    if (error === "account_not_linked") {
        return "An account with this email already exists. Sign in to it, then connect this provider in Settings."
    }
    if (error === "account_already_linked_to_different_user") {
        return "That account is already connected to another GroundsPH account."
    }
    return action === "signin"
        ? "We couldn't sign you in. Please try again."
        : "We couldn't connect that account. Please try again."
}
