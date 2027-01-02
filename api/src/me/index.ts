import type { AnyElysia } from "elysia"
import { registerFeedRoutes } from "./feed"
import { registerFollowRoutes } from "./follows"
import { registerNotificationRoutes } from "./notifications"
import { registerDeviceRoutes } from "./devices"
import { registerNotificationPreferenceRoutes } from "./notification-preferences"
import type { EntitlementOptions } from "../entitlements"
import { registerRecordRoutes } from "./records"
import { registerSavedListRoutes } from "./saved-lists"
import { registerMeRoutes as registerMeIdentityRoutes } from "./routes"
import type { RouteRegistrar } from "./types"

export function registerMeRoutes(
    app: unknown,
    options: EntitlementOptions = {},
): void {
    const routes = app as AnyElysia
    const registrar = app as RouteRegistrar
    registerMeIdentityRoutes(routes)
    registerDeviceRoutes(registrar)
    registerNotificationPreferenceRoutes(registrar)
    registerNotificationRoutes(registrar)
    registerFollowRoutes(registrar)
    registerFeedRoutes(registrar)
    registerRecordRoutes(registrar, options)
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
export {
    collapseIdentifierFor,
    buildPushPayload,
    deliverPushNotification,
    isEnvironmentMismatch,
    isInvalidTokenResult,
    type ApnsPayload,
    type ApnsPushRequest,
    type DeliverPushOptions,
    type DeliverPushResult,
    type PrunedToken,
    type PushDeliveryAttempt,
    type PushNotificationInput,
    type PushTransport,
    type PushTransportMessage,
    type PushTransportResult,
    type StructuredDeepLink,
} from "./push"
export { pruneInvalidToken } from "./devices"
export {
    isNotificationEnabled,
    listNotificationPreferences,
    loadActiveDevicesForUser,
    pruneInvalidPushToken,
    saveNotificationPreferences,
    upsertDevice,
    updateDevice,
    deleteDevice,
    registerWidgetPushToken,
    type ApnsEnvironment,
    type DeviceInput,
    type DevicePatch,
    type DeviceRecord,
    type NotificationPreferenceRecord,
    type WidgetPushTokenRecord,
} from "./device-repository"
