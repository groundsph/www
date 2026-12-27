import { auth } from "@/lib/auth-config"
import { VISITOR_ADDRESS_HEADER, verifiedVisitorAddress } from "@/utils/auth/visitor-address"
import { CLIENT_ADDRESS_HEADER } from "../rate-limit/subject"

export const AUTH_MOUNT_PATH = "/v1/auth"
export const BETTER_AUTH_BASE_PATH = "/api/auth"

const WARNING_INTERVAL_MS = 60_000
let warnedAt = -Infinity

function warnUnverifiedVisitor(): void {
    if (Date.now() - warnedAt < WARNING_INTERVAL_MS) return
    warnedAt = Date.now()
    console.warn(
        `[api] ${VISITOR_ADDRESS_HEADER} did not verify; check that the website and the API hold the same BETTER_AUTH_SECRET and that their clocks agree.`,
    )
}

export function rewriteAuthRequestForBetterAuth(request: Request): Request {
    const url = new URL(request.url)
    const suffix = url.pathname === "/" ? "" : url.pathname
    url.pathname = `${BETTER_AUTH_BASE_PATH}${suffix}`
    const rewritten = new Request(url.toString(), request)
    const visitor = verifiedVisitorAddress(rewritten.headers)
    if (visitor) rewritten.headers.set(CLIENT_ADDRESS_HEADER, visitor)
    else if (rewritten.headers.has(VISITOR_ADDRESS_HEADER)) warnUnverifiedVisitor()
    rewritten.headers.delete(VISITOR_ADDRESS_HEADER)
    return rewritten
}

export function handleAuthRequest(request: Request): Promise<Response> {
    return auth.handler(rewriteAuthRequestForBetterAuth(request))
}
