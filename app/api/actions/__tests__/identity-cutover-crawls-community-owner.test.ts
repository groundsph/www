import { describe, it, expect, beforeEach, mock } from "bun:test"
import { PgDialect } from "drizzle-orm/pg-core"
import {
    cafeClaims,
    cafeCrawls,
    cafeCrawlItems,
    cafeEditSuggestions,
    cafes,
    collections,
    ownerReviewResponses,
    reviews,
    user,
} from "@/db/schema"

/**
 * Cut-over seam tests for ticket 12 (crawls, community, owner, suggestions,
 * claims, cafes). They exercise the actions against a recording Drizzle stub
 * so each query's table, joins and selected columns can be asserted directly.
 * A join that slips back to the profile table, or an alias that drops a field
 * the mapper needs, fails here rather than on a page.
 */

type Row = Record<string, unknown>

interface JoinRecord {
    kind: "left" | "inner"
    table: unknown
    condition: unknown
}

interface QueryRecord {
    fields: Record<string, unknown>
    table: unknown
    joins: JoinRecord[]
    where?: unknown
    orderBy?: unknown[]
    limit?: number
    offset?: number
}

const queries: QueryRecord[] = []
let respond: (query: QueryRecord) => Row[] = () => []

let mockCaller: { id: string; name?: string; email?: string } | null = null

mock.module("next/headers", () => ({
    headers: () => Promise.resolve({ get: (key: string) => (key === "host" ? "localhost:3000" : null) }),
}))

mock.module("next/cache", () => ({
    revalidatePath: () => {},
    revalidateTag: () => {},
}))

mock.module("@/lib/auth", () => ({
    getCurrentUser: () => Promise.resolve(mockCaller),
    auth: {
        api: {
            getSession: () =>
                Promise.resolve(
                    mockCaller
                        ? {
                              user: {
                                  ...mockCaller,
                                  email: mockCaller.email ?? "user@example.com",
                                  name: mockCaller.name ?? "Test User",
                              },
                          }
                        : null
                ),
        },
    },
}))

mock.module("@/utils/moderation/region-access", () => ({
    getModeratorRegionsForCurrentUser: async () => [],
    normalizeRegions: (regions?: string[] | null) => regions ?? [],
    canAccessRegion: () => true,
}))

function makeSelectChain(fields: Record<string, unknown>) {
    const record: QueryRecord = { fields, table: undefined, joins: [] }
    queries.push(record)

    const resolveRows = () => Promise.resolve(respond(record))

    const chain: Record<string, unknown> = {}
    chain.from = (table: unknown) => {
        record.table = table
        return chain
    }
    chain.leftJoin = (table: unknown, condition: unknown) => {
        record.joins.push({ kind: "left", table, condition })
        return chain
    }
    chain.innerJoin = (table: unknown, condition: unknown) => {
        record.joins.push({ kind: "inner", table, condition })
        return chain
    }
    chain.where = (where: unknown) => {
        record.where = where
        return chain
    }
    chain.orderBy = (...orderBy: unknown[]) => {
        record.orderBy = orderBy
        return chain
    }
    chain.groupBy = () => chain
    chain.having = () => chain
    chain.limit = (limit: number) => {
        record.limit = limit
        return chain
    }
    chain.offset = (offset: number) => {
        record.offset = offset
        return chain
    }
    chain.then = (resolve: (value: Row[]) => unknown, reject: (reason: unknown) => unknown) =>
        resolveRows().then(resolve, reject)
    chain.catch = (reject: (reason: unknown) => unknown) => resolveRows().catch(reject)
    return chain
}

mock.module("@/db", () => ({
    db: {
        select: (fields: Record<string, unknown>) => makeSelectChain(fields),
        update: () => ({
            set: () => ({
                where: () => ({
                    then: (resolve: (value: unknown) => unknown) => Promise.resolve(undefined).then(resolve),
                    catch: (reject: (reason: unknown) => unknown) =>
                        Promise.resolve(undefined).catch(reject),
                }),
            }),
        }),
        insert: () => ({
            values: () => ({
                returning: () => Promise.resolve([]),
            }),
        }),
    },
}))

const crawls = await import("@/app/api/actions/cafe-crawls")
const community = await import("@/app/api/actions/community")
const owner = await import("@/app/api/actions/owner")
const suggestions = await import("@/app/api/actions/suggestions")
const claim = await import("@/app/api/actions/claim")
const cafe = await import("@/app/api/actions/cafe")

const dialect = new PgDialect()

function renderSql(expression: unknown): string | null {
    if (!expression) return null
    return dialect.sqlToQuery(expression as Parameters<typeof dialect.sqlToQuery>[0]).sql
}

function findQuery(predicate: (query: QueryRecord) => boolean): QueryRecord {
    const query = queries.find(predicate)
    if (!query) {
        throw new Error(`Expected query not found. Logged queries: ${JSON.stringify(queries.map((q) => String((q.table as { [key: symbol]: unknown })?.[Symbol.for("drizzle:Name")])))}`)
    }
    return query
}

function tableName(query: QueryRecord): string | undefined {
    return (query.table as { [key: symbol]: unknown } | undefined)?.[Symbol.for("drizzle:Name")] as
        | string
        | undefined
}

function authorFields(query: QueryRecord) {
    expect(query.fields.id).toBe(user.id)
    expect(query.fields.username).toBe(user.username)
    expect(query.fields.displayName).toBe(user.name)
    expect(query.fields.avatarUrl).toBe(user.image)
}

beforeEach(() => {
    queries.length = 0
    respond = () => []
    mockCaller = null
})

const author = {
    id: "11111111-1111-4111-8111-111111111111",
    username: "alice",
    displayName: "Alice",
    avatarUrl: "https://cdn.example/alice.webp",
}

describe("cut-over: no action references the profile table", () => {
    const files = [
        "app/api/actions/cafe-crawls.ts",
        "app/api/actions/community.ts",
        "app/api/actions/owner.ts",
        "app/api/actions/suggestions.ts",
        "app/api/actions/claim.ts",
        "app/api/actions/cafe.ts",
    ]

    for (const file of files) {
        it(`${file} has no profile-table reference`, async () => {
            const source = await Bun.file(file).text()
            expect(source).not.toMatch(/\bprofiles\b/)
        })
    }
})

describe("cut-over: crawl and collection author joins", () => {
    it("getPublicCafeCrawls resolves authors from the user table", async () => {
        const crawlRow = {
            id: "crawl-1",
            title: "North loop",
            slug: "north-loop",
            description: null,
            coverImage: null,
            itemCount: 2,
            viewsCount: 3,
            savesCount: 4,
            likesCount: 5,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            userId: author.id,
        }

        respond = (query) => {
            if (query.table === cafeCrawls) {
                return "count" in query.fields ? [{ count: 1 }] : [crawlRow]
            }
            if (query.table === user) return [author]
            return []
        }

        const result = await crawls.getPublicCafeCrawls(1, 12)

        const authorQuery = findQuery((query) => query.table === user)
        authorFields(authorQuery)
        expect(authorQuery.joins).toEqual([])
        expect(result.crawls).toHaveLength(1)
        expect(result.crawls[0].author).toEqual(author)
        expect(result.total).toBe(1)
    })

    it("getCafeCrawlById joins the author from the user table", async () => {
        const crawlRow = {
            id: "crawl-1",
            userId: author.id,
            title: "North loop",
            slug: "north-loop",
            description: null,
            coverImage: null,
            status: "published",
            isPublic: true,
            itemCount: 0,
            viewsCount: 0,
            savesCount: 0,
            likesCount: 0,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            updatedAt: new Date("2026-01-01T00:00:00.000Z"),
            authorDisplayName: author.displayName,
            authorUsername: author.username,
            authorAvatarUrl: author.avatarUrl,
        }

        respond = (query) => {
            if (query.table === cafeCrawls) return [crawlRow]
            if (query.table === cafeCrawlItems) return []
            return []
        }

        const result = await crawls.getCafeCrawlById("crawl-1")

        const crawlQuery = findQuery((query) => query.table === cafeCrawls)
        expect(crawlQuery.joins.map((join) => join.table)).toEqual([user])
        expect(crawlQuery.fields.authorDisplayName).toBe(user.name)
        expect(crawlQuery.fields.authorUsername).toBe(user.username)
        expect(crawlQuery.fields.authorAvatarUrl).toBe(user.image)
        expect(result?.author).toEqual({
            id: author.id,
            username: author.username,
            displayName: author.displayName,
            avatarUrl: author.avatarUrl,
        })
    })

    it("getPublicCollections resolves collection authors from the user table", async () => {
        const collectionRow = {
            id: "collection-1",
            title: "Quiet corners",
            slug: "quiet-corners",
            description: null,
            coverImage: null,
            itemCount: 1,
            viewsCount: 2,
            likesCount: 3,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            userId: author.id,
        }

        respond = (query) => {
            if (query.table === collections) {
                return "count" in query.fields ? [{ count: 1 }] : [collectionRow]
            }
            if (query.table === user) return [author]
            return []
        }

        const result = await community.getPublicCollections(1, 12, "recent")

        const authorQuery = findQuery((query) => query.table === user)
        authorFields(authorQuery)
        expect(result.collections[0].author).toEqual(author)
        expect(result.total).toBe(1)
    })
})

describe("cut-over: community directory ordering", () => {
    it("getFeaturedUsers filters profile_completed and orders by total_contribution descending on user", async () => {
        const rows = [
            { id: "u1", username: "alice", displayName: "Alice", avatarUrl: null, bio: null, isSupporter: true },
            { id: "u2", username: "bob", displayName: "Bob", avatarUrl: null, bio: null, isSupporter: false },
        ]
        respond = (query) => (query.table === user ? rows : [])

        const result = await community.getFeaturedUsers(8)

        const query = findQuery((q) => q.table === user)
        authorFields(query)
        expect(renderSql(query.where)).toBe('"user"."profile_completed" = $1')
        expect((query.where as { queryChunks?: unknown[] }) !== undefined).toBe(true)
        expect(dialect.sqlToQuery(query.where as Parameters<typeof dialect.sqlToQuery>[0]).params).toEqual([true])
        expect(renderSql(query.orderBy?.[0])).toBe('"user"."total_contribution" desc')
        expect(result.map((u) => u.id)).toEqual(["u1", "u2"])
        expect(result[0]).toEqual({
            id: "u1",
            username: "alice",
            displayName: "Alice",
            avatarUrl: null,
            bio: null,
            isSupporter: true,
        })
    })

    it("searchUsers reads name, username and image from the user table", async () => {
        mockCaller = { id: "11111111-1111-4111-8111-aaaaaaaaaaaa" }
        const rows = [
            {
                id: "u1",
                username: "alice",
                displayName: "Alice",
                avatarUrl: author.avatarUrl,
                bio: "flat white",
                isSupporter: true,
            },
        ]
        respond = (query) => (query.table === user ? rows : [])

        const result = await community.searchUsers("ali", 20)

        const query = findQuery((q) => q.table === user)
        authorFields(query)
        expect(query.fields.bio).toBe(user.bio)
        expect(query.fields.isSupporter).toBe(user.isSupporter)
        expect(renderSql(query.where)).toContain('lower("user"."username")')
        expect(renderSql(query.where)).toContain('lower("user"."name")')
        expect(result[0].displayName).toBe("Alice")
        expect(result[0].avatarUrl).toBe(author.avatarUrl)
    })
})

describe("cut-over: owner review joins", () => {
    it("getCafeReviewsForOwner joins the review author from the user table", async () => {
        mockCaller = { id: "owner-1" }
        const reviewRow = {
            id: "review-1",
            rating: 5,
            comment: "Great",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            isPinnedByOwner: false,
            pinnedAt: null,
            authorId: author.id,
            authorUsername: author.username,
            authorDisplayName: author.displayName,
            authorAvatarUrl: author.avatarUrl,
        }

        respond = (query) => {
            if (query.table === cafes) return [{ ownerIds: ["owner-1"] }]
            if (query.table === reviews) return [reviewRow]
            if (query.table === ownerReviewResponses) return []
            return []
        }

        const result = await owner.getCafeReviewsForOwner("cafe-1")

        const reviewQuery = findQuery((query) => query.table === reviews)
        expect(reviewQuery.joins.map((join) => join.table)).toEqual([user])
        expect(reviewQuery.fields.authorId).toBe(user.id)
        expect(reviewQuery.fields.authorUsername).toBe(user.username)
        expect(reviewQuery.fields.authorDisplayName).toBe(user.name)
        expect(reviewQuery.fields.authorAvatarUrl).toBe(user.image)
        expect(result[0].author).toEqual({
            id: author.id,
            username: author.username,
            display_name: author.displayName,
            avatar_url: author.avatarUrl,
        })
    })

    it("getOwnerResponseForReview joins the owner from the user table", async () => {
        const responseRow = {
            id: "response-1",
            reviewId: "review-1",
            ownerId: author.id,
            response: "Thank you",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            updatedAt: new Date("2026-01-01T00:00:00.000Z"),
            ownerUsername: author.username,
            ownerDisplayName: author.displayName,
            ownerAvatarUrl: author.avatarUrl,
        }

        respond = (query) => (query.table === ownerReviewResponses ? [responseRow] : [])

        const result = await owner.getOwnerResponseForReview("review-1")

        const responseQuery = findQuery((query) => query.table === ownerReviewResponses)
        expect(responseQuery.joins.map((join) => join.table)).toEqual([user])
        expect(responseQuery.fields.ownerUsername).toBe(user.username)
        expect(responseQuery.fields.ownerDisplayName).toBe(user.name)
        expect(responseQuery.fields.ownerAvatarUrl).toBe(user.image)
        expect(result?.owner).toEqual({
            id: author.id,
            username: author.username,
            display_name: author.displayName,
            avatar_url: author.avatarUrl,
        })
    })
})

describe("cut-over: suggestion authors and claimants", () => {
    it("getPendingSuggestions joins suggestion authors from the user table", async () => {
        mockCaller = { id: "11111111-1111-4111-8111-aaaaaaaaaaaa" }
        const suggestionRow = {
            id: "suggestion-1",
            cafeId: "cafe-1",
            userId: author.id,
            status: "pending",
            suggestedChanges: { name: "New name" },
            suggestedImages: null,
            adminNotes: null,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            updatedAt: new Date("2026-01-01T00:00:00.000Z"),
            reviewedAt: null,
            reviewedBy: null,
            cafeName: "Cafe One",
            cafeSlug: "cafe-one",
            cafeThumbnail: null,
            authorDisplayName: author.displayName,
            authorUsername: author.username,
            authorAvatarUrl: author.avatarUrl,
        }

        respond = (query) => {
            if (query.table === user) {
                if ("role" in query.fields) return [{ role: "admin" }]
                return []
            }
            if (query.table === cafeEditSuggestions) return [suggestionRow]
            return []
        }

        const result = await suggestions.getPendingSuggestions()

        const mainQuery = findQuery((query) => query.table === cafeEditSuggestions)
        expect(mainQuery.joins.map((join) => join.table)).toContain(user)
        expect(mainQuery.fields.authorDisplayName).toBe(user.name)
        expect(mainQuery.fields.authorUsername).toBe(user.username)
        expect(mainQuery.fields.authorAvatarUrl).toBe(user.image)
        expect(result[0].author).toEqual({
            id: author.id,
            display_name: author.displayName,
            username: author.username,
            avatar_url: author.avatarUrl,
        })
    })

    it("getCafeSuggestions joins suggestion authors from the user table", async () => {
        mockCaller = { id: "11111111-1111-4111-8111-aaaaaaaaaaaa" }
        const suggestionRow = {
            id: "suggestion-1",
            cafeId: "cafe-1",
            userId: author.id,
            status: "pending",
            suggestedChanges: { name: "New name" },
            suggestedImages: null,
            adminNotes: null,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            updatedAt: new Date("2026-01-01T00:00:00.000Z"),
            reviewedAt: null,
            reviewedBy: null,
            authorDisplayName: author.displayName,
            authorUsername: author.username,
            authorAvatarUrl: author.avatarUrl,
        }

        respond = (query) => {
            if (query.table === user) {
                if ("role" in query.fields) return [{ role: "admin" }]
                return []
            }
            if (query.table === cafeEditSuggestions) return [suggestionRow]
            return []
        }

        const result = await suggestions.getCafeSuggestions("cafe-1")

        const mainQuery = findQuery((query) => query.table === cafeEditSuggestions)
        expect(mainQuery.joins.map((join) => join.table)).toEqual([user])
        expect(mainQuery.fields.authorDisplayName).toBe(user.name)
        expect(mainQuery.fields.authorUsername).toBe(user.username)
        expect(mainQuery.fields.authorAvatarUrl).toBe(user.image)
        expect(result[0].author).toEqual({
            id: author.id,
            display_name: author.displayName,
            username: author.username,
            avatar_url: author.avatarUrl,
        })
    })

    it("getPendingClaims joins claimants from the user table", async () => {
        mockCaller = { id: "11111111-1111-4111-8111-aaaaaaaaaaaa" }
        const claimRow = {
            id: "claim-1",
            cafeId: "cafe-1",
            userId: author.id,
            status: "pending",
            proofText: "I own it",
            proofDocumentUrl: null,
            proofDocumentUrls: null,
            adminNotes: null,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            reviewedAt: null,
            reviewedBy: null,
            cafeName: "Cafe One",
            cafeSlug: "cafe-one",
            cafeThumbnail: null,
            userDisplayName: author.displayName,
            userUsername: author.username,
            userAvatarUrl: author.avatarUrl,
        }

        respond = (query) => {
            if (query.table === user) {
                if ("role" in query.fields) return [{ role: "admin" }]
                return []
            }
            if (query.table === cafeClaims) return [claimRow]
            return []
        }

        const result = await claim.getPendingClaims()

        const mainQuery = findQuery((query) => query.table === cafeClaims)
        expect(mainQuery.joins.map((join) => join.table)).toContain(user)
        expect(mainQuery.fields.userDisplayName).toBe(user.name)
        expect(mainQuery.fields.userUsername).toBe(user.username)
        expect(mainQuery.fields.userAvatarUrl).toBe(user.image)
        expect(result[0].user).toEqual({
            id: author.id,
            display_name: author.displayName,
            username: author.username,
            avatar_url: author.avatarUrl,
        })
    })
})

describe("cut-over: cafe contributors", () => {
    it("getCafeBySlug resolves the contributor from the user table", async () => {
        const cafeRow = {
            id: "cafe-1",
            name: "Cafe One",
            slug: "cafe-one",
            thumbnail: null,
            description: null,
            addressDisplay: "1 Main St",
            area: null,
            cityMunicipality: "Makati",
            province: "Metro Manila",
            region: "NCR",
            lat: null,
            lng: null,
            priceLevel: null,
            coffeeStyle: null,
            roaster: null,
            brewMethods: null,
            specialty: null,
            milkOptions: null,
            tags: null,
            operatingHours: null,
            socials: null,
            phone: null,
            email: null,
            websiteUrl: null,
            paymentMethods: null,
            hasWifi: null,
            hasSmoking: null,
            hasSockets: null,
            hasAircon: null,
            hasParking: null,
            hasOutdoorSeating: null,
            hasIndoorSeating: null,
            hasRestroom: null,
            hasBidet: null,
            hasNonDairy: null,
            hasDecaf: null,
            isPetFriendly: null,
            isWorkFriendly: null,
            servesFood: null,
            isActive: true,
            isPublished: true,
            isVerified: false,
            isClaimed: false,
            ownerIds: null,
            contributorId: author.id,
            featuredUntil: null,
            isHiddenGem: false,
            findingHint: null,
            isChain: false,
            isHalalCertified: false,
            strawType: null,
            strawTypeOther: null,
            createdAt: null,
            updatedAt: null,
            averageRating: null,
            totalReviews: null,
            gallery: null,
        }

        respond = (query) => {
            if (query.table === cafes) return [cafeRow]
            if (query.table === user) return [author]
            return []
        }

        const result = await cafe.getCafeBySlug("cafe-one")

        const contributorQuery = findQuery((query) => query.table === user)
        authorFields(contributorQuery)
        expect(tableName(contributorQuery)).toBe("user")
        expect(result?.contributor).toEqual({
            id: author.id,
            username: author.username,
            display_name: author.displayName,
            avatar_url: author.avatarUrl,
        })
    })
})
