import type { AnyElysia } from "elysia"
import { registerFeedRoutes } from "./feed"
import { registerFollowRoutes } from "./follows"
import { registerNotificationRoutes } from "./notifications"
import { registerRecordRoutes } from "./records"
import { registerSavedListRoutes } from "./saved-lists"
import { registerMeRoutes as registerMeIdentityRoutes } from "./routes"
import type { RouteRegistrar } from "./types"

export function registerMeRoutes(app: unknown): void {
    const routes = app as AnyElysia
    const registrar = app as RouteRegistrar
    registerMeIdentityRoutes(routes)
    registerNotificationRoutes(registrar)
    registerFollowRoutes(registrar)
    registerFeedRoutes(registrar)
    registerRecordRoutes(registrar)
    registerSavedListRoutes(registrar)
}

export { groupCheckInsByCafe, followedUsersFeed } from "./feed"
export type { FeedCheckIn, FeedVisitor, GroupedCafeFeed } from "./feed"
export type { RouteRegistrar } from "./types"
export {
    CONFIRMATION_IDENTIFIER_PREFIX,
    CONFIRMATION_TTL_SECONDS,
    ConfirmationStore,
    createConfirmationStore,
    type ConfirmationConsumeResult,
} from "./confirmations"
export { MAX_API_KEYS_PER_USER, generateApiKey, hashApiKey } from "./api-keys"
export { toPublicProfile } from "./profile-projection"
export { USERNAME_AVAILABILITY_RATE_LIMIT } from "./routes"
export { loadPublicProfileByUsername } from "./repository"
export type {
    MeApiKey,
    MeAuthMethods,
    MeLinkedAccount,
    MeProfile,
    MeProfilePatch,
    MeSession,
    PublicProfile,
} from "./types"
