import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/db"
import { session, user } from "@/db/schema"
import { eq } from "drizzle-orm"
import { PASSWORD_RESET_PATH } from "@/utils/password-reset"
import { canonicalCityRedirectPath } from "@/utils/seo/city-landing"

// Routes that require authentication (exact match)
const protectedRoutesExact = ["/profile", "/profile/settings", "/profile/claim-supporter", "/profile/visits", "/profile/activity"]
// Routes that require authentication (prefix match)
const protectedRoutesPrefixes = ["/submit", "/owner", "/manage", "/writer", "/profile/collections"]
// Routes to skip auth checks entirely (performance optimization)
const skipAuthPrefixes = ["/api/", "/_next/", "/auth/callback"]

/**
 * Helper to check if a route requires authentication
 */
function isProtectedRoute(pathname: string): boolean {
    return (
        protectedRoutesExact.includes(pathname) ||
        protectedRoutesPrefixes.some((route) => pathname.startsWith(route))
    )
}

/**
 * Helper to check if auth checks should be skipped entirely
 */
function shouldSkipAuth(pathname: string): boolean {
    return skipAuthPrefixes.some((prefix) => pathname.startsWith(prefix))
}

/**
 * Session cookie names Better Auth can set, in preference order. Production
 * uses the `__Secure-` prefixed name; the unprefixed one is a fallback for
 * older or non-secure configurations.
 */
const SESSION_COOKIE_NAMES = [
    "__Secure-better-auth.session_token",
    "better-auth.session_token",
] as const

/**
 * Extract every session token the request carries, in preference order.
 *
 * A browser can hold both a legacy host-only session cookie (set before
 * cross-subdomain cookies were enabled) and the current `Domain=grounds.ph`
 * cookie for the same name, and sends both. Next's `request.cookies.get()`
 * takes the first match while Better Auth takes the last, so reading a single
 * cookie can disagree with the client session and bounce a signed-in user to
 * `/auth`. Collect all candidates; the live session row decides which token
 * wins. Within a cookie name the last (most recently set) value is preferred,
 * matching Better Auth's own parser, and `__Secure-` wins over the unprefixed
 * cookie.
 */
function sessionTokensFromRequest(request: NextRequest): string[] {
    const header = request.headers.get("cookie")
    if (!header) return []

    const valuesByName = new Map<string, string[]>()
    for (const part of header.split(";")) {
        const separator = part.indexOf("=")
        if (separator === -1) continue
        const name = part.slice(0, separator).trim()
        if (!(SESSION_COOKIE_NAMES as readonly string[]).includes(name)) continue

        let rawValue = part.slice(separator + 1).trim()
        if (
            rawValue.length >= 2 &&
            rawValue.startsWith('"') &&
            rawValue.endsWith('"')
        ) {
            rawValue = rawValue.slice(1, -1)
        }

        let decodedValue = rawValue
        try {
            decodedValue = decodeURIComponent(rawValue)
        } catch {
            // Malformed percent-encoding: use the raw cookie value.
        }

        // Signed cookie format is `token.signature`.
        const signatureIndex = decodedValue.lastIndexOf(".")
        const token = signatureIndex > 0 ? decodedValue.slice(0, signatureIndex) : decodedValue
        if (!token) continue

        const values = valuesByName.get(name) ?? []
        values.push(token)
        valuesByName.set(name, values)
    }

    const tokens: string[] = []
    for (const name of SESSION_COOKIE_NAMES) {
        const values = valuesByName.get(name)
        if (!values) continue
        for (const token of [...values].reverse()) {
            if (!tokens.includes(token)) tokens.push(token)
        }
    }
    return tokens
}

/**
 * Get authenticated user from session tokens, trying each candidate until one
 * matches a live session row.
 */
async function getAuthUser(tokens: string[]) {
    try {
        for (const token of tokens) {
            const sessionResult = await db
                .select({
                    user: user,
                    session: session,
                })
                .from(session)
                .innerJoin(user, eq(session.userId, user.id))
                .where(eq(session.token, token))
                .limit(1)

            const validSession = sessionResult[0]
            if (validSession && new Date(validSession.session.expiresAt) > new Date()) {
                return validSession.user
            }
        }
        return null
    } catch (error) {
        console.error("Middleware auth check failed:", error)
        return null
    }
}

/**
 * Check if user has completed profile setup
 */
async function hasCompletedProfile(userId: string): Promise<boolean> {
    try {
        const profileResult = await db
            .select({ profileCompleted: user.profileCompleted })
            .from(user)
            .where(eq(user.id, userId))
            .limit(1)

        return !!profileResult[0]?.profileCompleted
    } catch {
        return false
    }
}

const CITY_LANDING_PATH = /^\/cafes\/location\/([^/]+)\/([^/]+)\/?$/

function decodePathSegment(segment: string): string {
    try {
        return decodeURIComponent(segment)
    } catch {
        return segment
    }
}

export async function proxy(request: NextRequest) {
    const { pathname } = request.nextUrl

    // Skip auth checks for API routes and static assets (performance)
    if (shouldSkipAuth(pathname)) {
        return NextResponse.next()
    }

    const cityMatch = CITY_LANDING_PATH.exec(pathname)
    if (cityMatch) {
        const canonicalPath = await canonicalCityRedirectPath(
            decodePathSegment(cityMatch[1]),
            decodePathSegment(cityMatch[2]),
        )
        if (canonicalPath && canonicalPath !== pathname) {
            return NextResponse.redirect(
                new URL(canonicalPath, request.url),
                301,
            )
        }
    }

    const isProtected = isProtectedRoute(pathname)
    // A reset link must open even where the browser already holds a session.
    const isAuthPage = pathname.startsWith("/auth") && pathname !== PASSWORD_RESET_PATH

    // Early exit: If route is not protected and not auth page, skip auth
    if (!isProtected && !isAuthPage) {
        return NextResponse.next()
    }

    // Get session token candidates
    const tokens = sessionTokensFromRequest(request)

    // No token = not authenticated
    if (tokens.length === 0) {
        if (isProtected) {
            const authUrl = request.nextUrl.clone()
            authUrl.pathname = "/auth"
            authUrl.searchParams.set("redirect", pathname)
            return NextResponse.redirect(authUrl)
        }
        return NextResponse.next()
    }

    // Validate session
    const authUser = await getAuthUser(tokens)

    if (!authUser) {
        if (isProtected) {
            const authUrl = request.nextUrl.clone()
            authUrl.pathname = "/auth"
            authUrl.searchParams.set("redirect", pathname)
            return NextResponse.redirect(authUrl)
        }
        return NextResponse.next()
    }

    // Check profile completion (only for protected routes)
    const profileCompleted = isProtected ? await hasCompletedProfile(authUser.id) : true

    // Protected route + incomplete profile = redirect to profile setup
    if (isProtected && !profileCompleted) {
        const authUrl = request.nextUrl.clone()
        authUrl.pathname = "/auth"
        authUrl.searchParams.set("setup", "username")
        authUrl.searchParams.set("redirect", pathname)
        return NextResponse.redirect(authUrl)
    }

    // Auth page + authenticated + profile complete = redirect away
    if (isAuthPage && !pathname.includes("/callback")) {
        const isSettingUpUsername = request.nextUrl.searchParams.get("setup") === "username"

        if (!profileCompleted || isSettingUpUsername) {
            return NextResponse.next()
        }

        const redirect = request.nextUrl.searchParams.get("redirect") || "/"
        const redirectUrl = request.nextUrl.clone()
        redirectUrl.pathname = redirect
        redirectUrl.searchParams.delete("redirect")
        redirectUrl.searchParams.delete("setup")
        return NextResponse.redirect(redirectUrl)
    }

    return NextResponse.next()
}

export const config = {
    matcher: [
        /*
         * Match all request paths except for:
         * - _next/static (static files)
         * - _next/image (image optimization files)
         * - favicon.ico (favicon file)
         * - public files (images, etc)
         */
        "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
    ],
}
