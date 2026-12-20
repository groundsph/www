export {
    AUTH_MOUNT_PATH,
    BETTER_AUTH_BASE_PATH,
    handleAuthRequest,
    rewriteAuthRequestForBetterAuth,
} from "./handler"
export {
    AUTH_REQUIREMENT_DETAIL_KEY,
    authGuardPlugin,
    DEFAULT_AUTH_REQUIREMENT,
} from "./guard"
export { loadProfileFromDatabase } from "./profile"
export { resolveBetterAuthSession } from "./session"
export {
    canAccessRegion,
    isStaffRole,
    normalizeRegions,
    normalizeRole,
    USER_ROLES,
    type AuthRequirement,
    type AuthSession,
    type IdentityOptions,
    type IdentitySessionInput,
    type IdentitySessionResolver,
    type RegionResolver,
    type RegionScopeContext,
    type UserRole,
    type Viewer,
    type ViewerProfile,
} from "./types"
export {
    assertOwnership,
    canManageResource,
    type OwnedResource,
    type OwnedResourceKind,
} from "./ownership"
