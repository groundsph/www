import { ApiError } from "../contract/errors"
import type { AuthRequirement, Viewer } from "../identity/types"
import { listQuerySchema, parseListQuery } from "../query"
import { apiPath } from "../platform"
import {
    badgesList,
    collectionsList,
    contributionsList,
    crawlsList,
    followList,
    reviewsList,
    visitsList,
} from "./lists"
import {
    readFollowCounts,
    readFollowList,
    readPublicProfile,
    readUserBadges,
    readUserCollections,
    readUserContributions,
    readUserCrawls,
    readUserReviews,
    readUserVisits,
} from "./repository"
import { resolveVisibleProfile } from "./visibility"

interface RouteHeaders {
    [key: string]: string | number | undefined
}

interface ProfileRouteContext {
    params: Record<string, string>
    query: Record<string, unknown>
    viewer: Viewer | null
    set: { headers: RouteHeaders; status?: number | string }
}

interface ProfileRouteOptions {
    auth: AuthRequirement
    query?: unknown
    detail?: { tags: string[]; summary: string }
}

export interface PublicProfileRouteRegistrar {
    get(
        path: string,
        handler: (context: ProfileRouteContext) => unknown | Promise<unknown>,
        options: ProfileRouteOptions,
    ): unknown
}

function markViewerDependent(set: { headers: RouteHeaders }) {
    set.headers["cache-control"] = "private, no-store"
    const rawVary = set.headers.vary
    const existing = rawVary === undefined ? "" : String(rawVary)
    const tokens = existing
        ? existing
              .split(",")
              .map((token) => token.trim())
              .filter(Boolean)
        : []
    for (const token of ["Authorization", "Cookie"]) {
        if (!tokens.some((part) => part.toLowerCase() === token.toLowerCase())) {
            tokens.push(token)
        }
    }
    set.headers.vary = tokens.join(", ")
}

/**
 * Register the public profile surface on the application instance so the
 * shared auth guard's `auth` macro, optional-session viewer and error
 * envelope all apply to these routes.
 */
export function registerPublicProfiles(app: PublicProfileRouteRegistrar) {
    app.get(
        apiPath("/users/:username"),
        async ({ params, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const profile = await readPublicProfile(target.id)
            if (!profile) throw new ApiError("not_found")
            return profile
        },
        {
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "Public profile of a person",
            },
        },
    )

    app.get(
        apiPath("/users/:username/reviews"),
        async ({ params, query, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const parsed = parseListQuery(query, reviewsList)
            return readUserReviews(target.id, viewerId, parsed)
        },
        {
            query: listQuerySchema({ list: reviewsList }),
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "A person's published reviews",
            },
        },
    )

    app.get(
        apiPath("/users/:username/collections"),
        async ({ params, query, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const parsed = parseListQuery(query, collectionsList)
            return readUserCollections(target.id, viewerId, parsed)
        },
        {
            query: listQuerySchema({ list: collectionsList }),
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "A person's collections",
            },
        },
    )

    app.get(
        apiPath("/users/:username/crawls"),
        async ({ params, query, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const parsed = parseListQuery(query, crawlsList)
            return readUserCrawls(target.id, viewerId, parsed)
        },
        {
            query: listQuerySchema({ list: crawlsList }),
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "A person's crawls",
            },
        },
    )

    app.get(
        apiPath("/users/:username/visits"),
        async ({ params, query, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const parsed = parseListQuery(query, visitsList)
            return readUserVisits(target.id, parsed)
        },
        {
            query: listQuerySchema({ list: visitsList }),
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "A person's visits grouped by cafe",
            },
        },
    )

    app.get(
        apiPath("/users/:username/badges"),
        async ({ params, query, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const parsed = parseListQuery(query, badgesList)
            return readUserBadges(target.id, parsed)
        },
        {
            query: listQuerySchema({ list: badgesList }),
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "A person's earned badges",
            },
        },
    )

    app.get(
        apiPath("/users/:username/contributions"),
        async ({ params, query, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const parsed = parseListQuery(query, contributionsList)
            return readUserContributions(target.id, parsed)
        },
        {
            query: listQuerySchema({ list: contributionsList }),
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "A person's contribution log",
            },
        },
    )

    app.get(
        apiPath("/users/:username/followers"),
        async ({ params, query, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const parsed = parseListQuery(query, followList)
            return readFollowList("followers", target.id, viewerId, parsed)
        },
        {
            query: listQuerySchema({ list: followList }),
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "People following a person",
            },
        },
    )

    app.get(
        apiPath("/users/:username/following"),
        async ({ params, query, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const parsed = parseListQuery(query, followList)
            return readFollowList("following", target.id, viewerId, parsed)
        },
        {
            query: listQuerySchema({ list: followList }),
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "People a person follows",
            },
        },
    )

    app.get(
        apiPath("/users/:username/follow-counts"),
        async ({ params, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            return readFollowCounts(target.id)
        },
        {
            auth: "public_session",
            detail: {
                tags: ["users"],
                summary: "A person's follower and following counts",
            },
        },
    )
}
