import { Elysia } from "elysia"
import { ApiError } from "../contract/errors"
import { parseAllowedOrigins, setRequestAuthScope } from "../contract/plugin"
import { loadProfileFromDatabase } from "./profile"
import { resolveBetterAuthSession } from "./session"
import {
    canAccessRegion,
    isStaffRole,
    type AuthRequirement,
    type AuthSession,
    type IdentityOptions,
    type RegionScopeContext,
    type Viewer,
    type ViewerProfile,
} from "./types"

export const DEFAULT_AUTH_REQUIREMENT = "session" as const
export const AUTH_REQUIREMENT_DETAIL_KEY = "x-auth-requirement"

function describeAuthRequirement(requirement: AuthRequirement): string {
    if (
        requirement === "public" ||
        requirement === "session" ||
        requirement === "public_session" ||
        requirement === "session_or_device"
    ) {
        return requirement
    }
    if (typeof requirement === "object" && requirement !== null) {
        if ("role" in requirement) return `role:${requirement.role}`
        if ("staff" in requirement) {
            return requirement.region ? "staff:region" : "staff"
        }
    }
    return DEFAULT_AUTH_REQUIREMENT
}

const requirementByRequest = new WeakMap<Request, AuthRequirement>()

function isAuthHandlerPath(request: Request, mountPath: string): boolean {
    const pathname = new URL(request.url).pathname
    return pathname === mountPath || pathname.startsWith(`${mountPath}/`)
}

function hasSessionCookie(request: Request): boolean {
    const cookie = request.headers.get("cookie")
    if (!cookie) return false
    return cookie
        .split(";")
        .map((part) => part.trim())
        .some((part) => /^(?:__Secure-)?better-auth\.session_token=/.test(part))
}

function isMutatingMethod(method: string): boolean {
    return method !== "GET" && method !== "HEAD" && method !== "OPTIONS"
}

function hasUntrustedOrigin(request: Request, allowedOrigins: readonly string[]): boolean {
    const origin = request.headers.get("origin")
    if (!origin) return false
    return !allowedOrigins.includes(origin)
}

function normalizeSession(value: unknown): AuthSession | null {
    if (!value || typeof value !== "object") return null
    const record = value as Record<string, unknown>
    const rawUser =
        record.user && typeof record.user === "object"
            ? (record.user as Record<string, unknown>)
            : null
    const userId =
        typeof record.userId === "string"
            ? record.userId
            : typeof rawUser?.id === "string"
              ? rawUser.id
              : typeof record.id === "string"
                ? record.id
                : null
    if (!userId) return null
    const expiresAt =
        typeof record.expiresAt === "string" || record.expiresAt instanceof Date
            ? record.expiresAt
            : undefined
    const createdAt =
        typeof record.createdAt === "string" || record.createdAt instanceof Date
            ? record.createdAt
            : typeof rawUser?.createdAt === "string" || rawUser?.createdAt instanceof Date
              ? rawUser.createdAt
              : undefined
    return {
        id: typeof record.id === "string" ? record.id : `session-${userId}`,
        userId,
        expiresAt,
        createdAt,
        user: {
            id: userId,
            email: typeof rawUser?.email === "string" ? rawUser.email : null,
            name: typeof rawUser?.name === "string" ? rawUser.name : null,
            image: typeof rawUser?.image === "string" ? rawUser.image : null,
        },
    }
}

function buildViewer(session: AuthSession, profile: ViewerProfile): Viewer {
    return {
        ...profile,
        email: session.user.email ?? null,
        name: session.user.name ?? null,
        image: session.user.image ?? null,
        sessionId: session.id,
        profile,
    }
}

interface GuardPluginOptions extends IdentityOptions {
    allowedOrigins?: readonly string[]
    authMountPath?: string
}

export function authGuardPlugin(options: GuardPluginOptions = {}) {
    const resolveSession = options.resolveSession ?? resolveBetterAuthSession
    const loadProfile = options.loadProfile ?? loadProfileFromDatabase
    const allowedOrigins = options.allowedOrigins
        ? [...options.allowedOrigins]
        : parseAllowedOrigins()
    const authMountPath = options.authMountPath ?? "/v1/auth"

    return new Elysia({ name: "grounds-auth" })
        .macro({
            auth: (requirement: AuthRequirement) => ({
                detail: {
                    [AUTH_REQUIREMENT_DETAIL_KEY]: describeAuthRequirement(requirement),
                } as Record<string, unknown>,
                transform({ request }: { request: Request }) {
                    requirementByRequest.set(request, requirement)
                    setRequestAuthScope(
                        request,
                        requirement === "public" ? "public" : "private",
                    )
                },
            }),
        })
        .resolve(async ({ request }: { request: Request }) => {
            if (isAuthHandlerPath(request, authMountPath)) {
                setRequestAuthScope(request, "private")
                return {
                    authRequirement: "public" as AuthRequirement,
                    authSession: null as AuthSession | null,
                    viewer: null as Viewer | null,
                }
            }

            const requirement = requirementByRequest.get(request) ?? DEFAULT_AUTH_REQUIREMENT
            setRequestAuthScope(
                request,
                requirement === "public" ? "public" : "private",
            )
            if (requirement === "public") {
                return {
                    authRequirement: requirement,
                    authSession: null as AuthSession | null,
                    viewer: null as Viewer | null,
                }
            }

            let resolved: unknown
            try {
                resolved = await resolveSession(request)
            } catch (error) {
                // Where signing in is optional an unrecognised credential is
                // anonymous, but the app must hear that its token is refused.
                const isOptional =
                    requirement === "public_session" || requirement === "session_or_device"
                if (!isOptional || !(error instanceof ApiError) || error.code !== "unauthenticated") {
                    throw error
                }
                resolved = null
            }
            const session = normalizeSession(resolved)
            if (!session) {
                return {
                    authRequirement: requirement,
                    authSession: null as AuthSession | null,
                    viewer: null as Viewer | null,
                }
            }

            const profile = await loadProfile(session.user.id)
            // A tombstoned or missing account is not an authenticated viewer,
            // even if the session row or a cached cookie still exists.
            if (!profile) {
                return {
                    authRequirement: requirement,
                    authSession: null,
                    viewer: null,
                }
            }
            return {
                authRequirement: requirement,
                authSession: session,
                viewer: buildViewer(session, profile),
            }
        })
        .onBeforeHandle(async (context) => {
            const request = context.request
            if (isAuthHandlerPath(request, authMountPath)) return

            const requirement = requirementByRequest.get(request) ?? DEFAULT_AUTH_REQUIREMENT

            if (
                isMutatingMethod(request.method) &&
                hasSessionCookie(request) &&
                hasUntrustedOrigin(request, allowedOrigins)
            ) {
                throw new ApiError("forbidden")
            }

            if (requirement === "public" || requirement === "public_session") return

            const viewer = context.viewer
            if (requirement === "session_or_device") {
                if (context.authSession && viewer) return
                const deviceId = request.headers.get("x-device-id")?.trim()
                if (deviceId) return
                throw new ApiError("unauthenticated")
            }

            if (!context.authSession || !viewer) {
                throw new ApiError("unauthenticated")
            }

            if (typeof requirement === "object" && requirement !== null) {
                if ("staff" in requirement && requirement.staff) {
                    if (!isStaffRole(viewer.role)) {
                        throw new ApiError("forbidden")
                    }
                } else if ("role" in requirement) {
                    if (viewer.role !== requirement.role) {
                        throw new ApiError("forbidden")
                    }
                }

                if (requirement.region) {
                    const regionContext: RegionScopeContext = {
                        request,
                        params: (context.params ?? {}) as Record<string, string | undefined>,
                        query: (context.query ?? {}) as Record<string, string | undefined>,
                        body: context.body,
                        viewer,
                    }
                    const targetRegion = await requirement.region(regionContext)
                    if (!canAccessRegion(viewer, targetRegion)) {
                        throw new ApiError("not_found")
                    }
                }
            }
        })
        .as("global")
}
