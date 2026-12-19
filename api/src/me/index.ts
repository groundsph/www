import { registerFeedRoutes } from "./feed"
import { registerFollowRoutes } from "./follows"
import { registerNotificationRoutes } from "./notifications"
import type { RouteRegistrar } from "./types"

export function registerMeRoutes(app: unknown): void {
    const routes = app as RouteRegistrar
    registerNotificationRoutes(routes)
    registerFollowRoutes(routes)
    registerFeedRoutes(routes)
}

export { groupCheckInsByCafe, followedUsersFeed } from "./feed"
export type { FeedCheckIn, FeedVisitor, GroupedCafeFeed } from "./feed"
export type { RouteRegistrar } from "./types"
