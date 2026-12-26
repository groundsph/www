export const USER_ROLES = ["user", "writer", "moderator", "admin"] as const

export type UserRole = (typeof USER_ROLES)[number]

export interface AuthSession {
    id: string
    userId: string
    expiresAt?: Date | string
    createdAt?: Date | string
    user: {
        id: string
        email?: string | null
        name?: string | null
        image?: string | null
        role?: string | null
    }
}

export interface IdentitySessionInput {
    id: string
    userId?: string
    expiresAt?: Date | string
    createdAt?: Date | string
    role?: string | null
    user?: {
        id?: string
        email?: string | null
        name?: string | null
        image?: string | null
    }
}

export type IdentitySessionResolver = (
    request: Request,
) => Promise<AuthSession | IdentitySessionInput | null>

export interface ViewerProfile {
    id: string
    username: string | null
    role: UserRole
    isPrivate: boolean
    profileCompleted: boolean
    moderatorRegions: string[]
}

export interface Viewer extends ViewerProfile {
    email: string | null
    name: string | null
    image: string | null
    sessionId: string
    profile: ViewerProfile
}

export interface RegionScopeContext {
    request: Request
    params: Record<string, string | undefined>
    query: Record<string, string | undefined>
    body: unknown
    viewer: Viewer
}

export type RegionResolver = (
    context: RegionScopeContext,
) => string | null | undefined | Promise<string | null | undefined>

export type AuthRequirement =
    | "public"
    | "public_session"
    | "session_or_device"
    | "session"
    | { staff: true; region?: RegionResolver }
    | { role: UserRole; region?: RegionResolver }

export interface IdentityOptions {
    resolveSession?: IdentitySessionResolver
    loadProfile?: (userId: string) => Promise<ViewerProfile | null>
}

export function normalizeRole(role: string | null | undefined): UserRole {
    return role === "writer" || role === "moderator" || role === "admin" ? role : "user"
}

export function normalizeRegions(regions: readonly string[] | null | undefined): string[] {
    if (!regions) return []
    const seen = new Set<string>()
    const result: string[] = []
    for (const region of regions) {
        const normalized = region.trim()
        if (!normalized || seen.has(normalized)) continue
        seen.add(normalized)
        result.push(normalized)
    }
    return result
}

export function isStaffRole(role: UserRole): boolean {
    return role === "moderator" || role === "admin"
}

export function canAccessRegion(viewer: Viewer, targetRegion: string | null | undefined): boolean {
    if (viewer.role === "admin") return true
    if (viewer.role !== "moderator") return true
    const regions = normalizeRegions(viewer.moderatorRegions)
    if (regions.length === 0) return true
    if (!targetRegion) return false
    return regions.includes(targetRegion)
}
