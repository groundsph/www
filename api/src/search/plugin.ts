import { t } from "elysia"
import { ApiError } from "../contract/errors"
import { apiPath } from "../platform"
import { SEARCH_RATE_LIMIT } from "./rates"
import {
    searchCafes,
    searchCommunity,
    searchMenuItems,
    searchUsers,
    unifiedSearch,
} from "./repository"
import {
    cafeSearchRowSchema,
    communitySearchResponseSchema,
    menuItemSearchRowSchema,
    searchQuerySchema,
    unifiedSearchResponseSchema,
    userSearchRowSchema,
} from "./schemas"

type RouteContext = {
    query: Record<string, unknown>
    viewer?: { id: string } | null
}

interface SearchRouteHost {
    get(
        path: string,
        handler: (context: RouteContext) => unknown,
        options?: Record<string, unknown>,
    ): unknown
}

export function registerSearchRoutes(app: unknown): void {
    const host = app as SearchRouteHost

    host.get(
        apiPath("/search"),
        (context) => unifiedSearch(context.query),
        {
            query: searchQuerySchema,
            response: { 200: unifiedSearchResponseSchema },
            auth: "public",
            rateLimit: SEARCH_RATE_LIMIT,
            detail: {
                tags: ["search"],
                summary:
                    "Unified search across cafes, people, blogs, crawls, collections, events and menu items",
            },
        },
    )

    host.get(
        apiPath("/search/cafes"),
        (context) => searchCafes(context.query),
        {
            query: searchQuerySchema,
            response: { 200: t.Array(cafeSearchRowSchema) },
            auth: "public",
            rateLimit: SEARCH_RATE_LIMIT,
            detail: {
                tags: ["search"],
                summary: "Search public cafes by name or address",
            },
        },
    )

    host.get(
        apiPath("/search/users"),
        (context) => {
            if (!context.viewer) throw new ApiError("unauthenticated")
            return searchUsers(context.query)
        },
        {
            query: searchQuerySchema,
            response: { 200: t.Array(userSearchRowSchema) },
            auth: "session",
            rateLimit: SEARCH_RATE_LIMIT,
            detail: {
                tags: ["search"],
                summary: "Search public people by username or display name",
            },
        },
    )

    host.get(
        apiPath("/search/menu-items"),
        (context) => searchMenuItems(context.query),
        {
            query: searchQuerySchema,
            response: { 200: t.Array(menuItemSearchRowSchema) },
            auth: "public",
            rateLimit: SEARCH_RATE_LIMIT,
            detail: {
                tags: ["search"],
                summary: "Search available menu items across public cafes",
            },
        },
    )

    host.get(
        apiPath("/search/community"),
        (context) => searchCommunity(context.query),
        {
            query: searchQuerySchema,
            response: { 200: communitySearchResponseSchema },
            auth: "public",
            rateLimit: SEARCH_RATE_LIMIT,
            detail: {
                tags: ["search"],
                summary: "Search published community blogs, crawls, collections and events",
            },
        },
    )
}
