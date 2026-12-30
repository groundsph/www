import { t } from "elysia"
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
    readProfileData,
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
    response?: unknown
    detail?: { tags: string[]; summary: string }
}

export interface PublicProfileRouteRegistrar {
    get(
        path: string,
        handler: (context: ProfileRouteContext) => unknown | Promise<unknown>,
        options: ProfileRouteOptions,
    ): unknown
}

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])
const nullableBoolean = t.Union([t.Boolean(), t.Null()])
const nullableStringArray = t.Union([t.Array(t.String()), t.Null()])

const pageSchema = t.Object({
    next_cursor: nullableString,
    has_more: t.Boolean(),
    limit: t.Number(),
})

const badgeDefinitionSchema = t.Object({
    id: t.String(),
    name: t.String(),
    description: t.String(),
    image_url: t.String(),
    category: t.String(),
    rarity: t.String(),
    metadata: t.Any(),
    created_at: nullableString,
})

const badgeAssignmentSchema = t.Object({
    id: t.String(),
    user_id: t.String(),
    badge_id: t.String(),
    awarded_at: nullableString,
    evidence_url: nullableString,
    badge: t.Union([badgeDefinitionSchema, t.Null()]),
})

const publicProfileSchema = t.Object({
    id: t.String(),
    username: nullableString,
    display_name: t.String(),
    avatar_url: nullableString,
    bio: nullableString,
    role: nullableString,
    is_supporter: nullableBoolean,
    support_since: nullableString,
    supporter_expires_at: nullableString,
    total_contribution: nullableNumber,
    profile_completed: nullableBoolean,
    passport: t.Any(),
    stats: t.Any(),
    created_at: nullableString,
    updated_at: nullableString,
    is_private: t.Boolean(),
    moderator_regions: nullableStringArray,
    badges: t.Array(badgeAssignmentSchema),
})

const userReviewSchema = t.Object({
    id: t.String(),
    rating: t.Number(),
    comment: t.String(),
    created_at: nullableString,
    cafe: t.Union([
        t.Object({
            name: t.String(),
            slug: t.String(),
            thumbnail: nullableString,
        }),
        t.Null(),
    ]),
    images: nullableStringArray,
    likes_count: t.Number(),
    is_liked: t.Boolean(),
    user_id: t.String(),
})

const reviewListResponseSchema = t.Object({
    data: t.Array(userReviewSchema),
    page: pageSchema,
})

const collectionSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    description: nullableString,
    coverImage: nullableString,
    itemCount: nullableNumber,
    isPublic: nullableBoolean,
    viewsCount: nullableNumber,
    likesCount: nullableNumber,
    savesCount: nullableNumber,
    createdAt: nullableString,
})

const collectionListResponseSchema = t.Object({
    data: t.Array(collectionSchema),
    page: pageSchema,
})

const crawlSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    description: nullableString,
    coverImage: nullableString,
    status: t.Optional(t.String()),
    is_public: t.Optional(t.Boolean()),
    isPublic: t.Optional(t.Boolean()),
    itemCount: t.Number(),
    viewsCount: t.Number(),
    savesCount: t.Number(),
    likesCount: t.Number(),
    createdAt: t.String(),
    author: t.Object({
        id: t.String(),
        username: t.String(),
        displayName: t.String(),
        avatarUrl: nullableString,
        is_supporter: t.Optional(t.Boolean()),
    }),
})

const crawlListResponseSchema = t.Object({
    data: t.Array(crawlSchema),
    page: pageSchema,
})

const visitSchema = t.Object({
    cafeId: t.String(),
    cafeName: t.String(),
    cafeSlug: t.String(),
    cafeThumbnail: nullableString,
    visitCount: t.Number(),
    lastVisit: nullableString,
})

const visitListResponseSchema = t.Object({
    data: t.Array(visitSchema),
    page: pageSchema,
})

const badgeListResponseSchema = t.Object({
    data: t.Array(badgeAssignmentSchema),
    page: pageSchema,
})

const contributionSchema = t.Object({
    id: t.String(),
    user_id: t.String(),
    cafe_id: t.String(),
    action_type: t.String(),
    details: t.Any(),
    created_at: nullableString,
    cafe: t.Object({
        id: t.String(),
        name: t.String(),
        slug: t.String(),
        thumbnail: t.String(),
    }),
})

const contributionListResponseSchema = t.Object({
    data: t.Array(contributionSchema),
    page: pageSchema,
})

const followUserSchema = t.Object({
    id: t.String(),
    username: t.String(),
    displayName: t.String(),
    avatarUrl: nullableString,
    is_supporter: t.Optional(t.Boolean()),
})

const followListResponseSchema = t.Object({
    data: t.Array(followUserSchema),
    page: pageSchema,
})

const followCountsResponseSchema = t.Object({
    followers: t.Number(),
    following: t.Number(),
})

const profileCafeFields = {
    cafe_id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
}

const profileDataSchema = t.Object({
    rank: t.Object({
        scout_rank: t.String(),
        activity_points: t.Number(),
        next_rank: nullableString,
        points_to_next_rank: t.Number(),
        progress: t.Number(),
    }),
    totals: t.Object({
        total_reviews: t.Number(),
        total_photos: t.Number(),
        total_scouted: t.Number(),
        contributions: t.Number(),
    }),
    visits: t.Array(
        t.Object({
            ...profileCafeFields,
            badge_stamp_url: nullableString,
            visit_count: t.Number(),
            first_visit: nullableString,
            last_visit: nullableString,
        }),
    ),
    favorite_spots: t.Array(t.Object({ ...profileCafeFields, visit_count: t.Number() })),
    favorites: t.Array(t.Object(profileCafeFields)),
    wishlist: t.Array(t.Object(profileCafeFields)),
    badges: t.Optional(
        t.Array(
            t.Object({
                ...badgeDefinitionSchema.properties,
                rarity: t.Union([t.Literal("common"), t.Literal("rare"), t.Literal("legendary")]),
                earned: t.Boolean(),
                awarded_at: nullableString,
            }),
        ),
    ),
})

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
            response: { 200: publicProfileSchema },
            detail: {
                tags: ["users"],
                summary: "Public profile of a person",
            },
        },
    )

    app.get(
        apiPath("/users/:username/profile-data"),
        async ({ params, viewer, set }) => {
            markViewerDependent(set)
            const viewerId = viewer?.id ?? null
            const target = await resolveVisibleProfile(params.username, viewerId)
            const data = await readProfileData(target.id)
            if (!data) throw new ApiError("not_found")
            return data
        },
        {
            auth: "public_session",
            response: { 200: profileDataSchema },
            detail: {
                tags: ["users"],
                summary: "Rank, totals, visit entries, saved cafes and badges of a person",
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
            response: { 200: reviewListResponseSchema },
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
            response: { 200: collectionListResponseSchema },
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
            response: { 200: crawlListResponseSchema },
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
            response: { 200: visitListResponseSchema },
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
            response: { 200: badgeListResponseSchema },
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
            response: { 200: contributionListResponseSchema },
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
            response: { 200: followListResponseSchema },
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
            response: { 200: followListResponseSchema },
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
            response: { 200: followCountsResponseSchema },
            detail: {
                tags: ["users"],
                summary: "A person's follower and following counts",
            },
        },
    )
}
