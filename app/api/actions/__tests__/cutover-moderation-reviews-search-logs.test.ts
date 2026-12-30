import { beforeEach, describe, expect, it, mock } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { SQL } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"
import {
    blogPosts,
    blogReports,
    cafes,
    mallCafeVerifications,
    reviews,
    systemLogs,
    user,
    widgetSnapshots,
} from "@/db/schema"

/**
 * Ticket 13: moderation, reviews, mall verification, blog reports, search and
 * logs read a person's record from Better Auth's `user` table instead of the
 * old `profiles` shadow table.
 *
 * The batch files are checked for any remaining reference to the shadow table,
 * and every joined query is exercised through a fake Drizzle builder that
 * records the table it reads from and the table it joins.
 */

const BATCH_FILES = [
    "app/api/actions/moderation.ts",
    "app/api/actions/review.ts",
    "app/api/actions/mall-cafe.ts",
    "app/api/actions/blog-report.ts",
    "app/api/actions/search.ts",
    "app/api/actions/system-logs.ts",
]

type QueryRecord = {
    kind: "select" | "insert" | "update" | "delete"
    table?: unknown
    from?: unknown
    joins: unknown[]
    selection?: Record<string, unknown>
    whereCondition?: SQL
    values?: unknown
    set?: unknown
    grouped?: unknown[]
}

let currentUser: { id: string } | null = null
let currentRole: "admin" | "moderator" | "writer" | "user" | null = "admin"
let records: QueryRecord[] = []
let respond: (record: QueryRecord, index: number) => unknown[] = () => []

function fakeBuilder(record: QueryRecord) {
    const resolve = () => {
        const index = records.indexOf(record)
        return respond(record, index)
    }
    const builder: Record<string, unknown> = {}
    const chain = (name: string, fn?: (...args: unknown[]) => void) => {
        builder[name] = (...args: unknown[]) => {
            fn?.(...args)
            return builder
        }
    }
    chain("from", (table) => {
        record.from = table
    })
    chain("innerJoin", (table) => {
        record.joins.push(table)
    })
    chain("leftJoin", (table) => {
        record.joins.push(table)
    })
    chain("where", (condition) => {
        record.whereCondition = condition as SQL
    })
    chain("orderBy")
    chain("groupBy", (...args) => {
        record.grouped = args
    })
    chain("limit")
    chain("offset")
    builder.then = (onFulfilled: unknown, onRejected: unknown) =>
        Promise.resolve()
            .then(resolve)
            .then(onFulfilled as (value: unknown) => unknown, onRejected as (reason: unknown) => unknown)
    return builder
}

mock.module("@/db", () => ({
    db: {
        select: (selection?: Record<string, unknown>) => {
            const record: QueryRecord = {
                kind: "select",
                selection,
                joins: [],
            }
            records.push(record)
            return fakeBuilder(record)
        },
        insert: (table: unknown) => {
            const record: QueryRecord = { kind: "insert", table, joins: [] }
            records.push(record)
            return {
                values: (values: unknown) => {
                    record.values = values
                    const result: Record<string, unknown> = {
                        then: (onFulfilled: unknown, onRejected: unknown) =>
                            Promise.resolve()
                                .then(() => respond(record, records.indexOf(record)))
                                .then(
                                    onFulfilled as (value: unknown) => unknown,
                                    onRejected as (reason: unknown) => unknown
                                ),
                    }
                    result.returning = () =>
                        Promise.resolve(respond(record, records.indexOf(record)))
                    return result
                },
            }
        },
        update: (table: unknown) => {
            const record: QueryRecord = { kind: "update", table, joins: [] }
            records.push(record)
            return {
                set: (set: unknown) => {
                    record.set = set
                    return {
                        where: () =>
                            Promise.resolve(respond(record, records.indexOf(record))),
                    }
                },
            }
        },
        delete: (table: unknown) => {
            const record: QueryRecord = { kind: "delete", table, joins: [] }
            records.push(record)
            return {
                where: () => Promise.resolve(respond(record, records.indexOf(record))),
            }
        },
    },
}))

mock.module("next/headers", () => ({
    headers: () => Promise.resolve({ get: () => null }),
}))

mock.module("next/cache", () => ({
    revalidatePath: () => {},
}))

mock.module("@/lib/auth", () => ({
    getCurrentUser: () => Promise.resolve(currentUser),
    auth: { api: { getSession: () => Promise.resolve(null) } },
}))

mock.module("@/app/api/actions/user-notifications", () => ({
    createNotification: () => Promise.resolve({ success: true }),
}))

mock.module("@/utils/storage/actions", () => ({
    deleteReviewImagesAction: () => Promise.resolve({ success: true }),
}))

const notifyCalls: unknown[][] = []
mock.module("@/app/api/actions/notify", () => ({
    notifyDiscordReviewReport: (...args: unknown[]) => {
        notifyCalls.push(args)
        return Promise.resolve()
    },
    notifyDiscordBlogReport: (...args: unknown[]) => {
        notifyCalls.push(args)
        return Promise.resolve()
    },
}))

mock.module("@/utils/badges/badge-logic", () => ({
    checkAndAwardBadges: () => Promise.resolve([]),
}))

mock.module("@/app/api/actions/admin", () => ({
    getUserRole: () => Promise.resolve(currentRole),
    isAdmin: () => Promise.resolve(currentRole === "admin"),
    updateUserActivityStats: () => Promise.resolve(),
}))

const moderation = await import("../moderation")
const review = await import("../review")
const mallCafe = await import("../mall-cafe")
const blogReport = await import("../blog-report")
const search = await import("../search")
const systemLogActions = await import("../system-logs")

function selections(record: QueryRecord): string[] {
    return Object.keys(record.selection ?? {})
}

function isAdminQuery(record: QueryRecord): boolean {
    const keys = selections(record)
    return keys.length === 1 && keys[0] === "role" && record.from === user
}

beforeEach(() => {
    currentUser = { id: "user-1" }
    currentRole = "admin"
    records = []
    notifyCalls.length = 0
    respond = () => []
})

describe("ticket 13 batch references the user table, not profiles", () => {
    it("leaves no reference to the profile table in any batch action file", () => {
        for (const file of BATCH_FILES) {
            const source = readFileSync(join(process.cwd(), file), "utf-8")
            expect(source).not.toMatch(/\bprofiles\b/)
        }
    })
})

describe("moderation queue joins", () => {
    it("returns pending posts with author fields joined from user", async () => {
        const createdAt = new Date("2026-12-01T00:00:00Z")
        respond = (record) => {
            if (isAdminQuery(record)) return [{ role: "admin" }]
            if (record.kind !== "select") return []
            const keys = selections(record)
            if (keys.includes("count")) return [{ count: 1 }]
            if (keys.includes("authorDisplayName")) {
                return [
                    {
                        id: "post-1",
                        title: "Post",
                        excerpt: null,
                        content: "Body",
                        coverImage: null,
                        category: "community",
                        status: "pending",
                        createdAt,
                        llmReview: null,
                        authorId: "user-1",
                        authorDisplayName: "Alice",
                        authorUsername: "alice",
                        authorAvatarUrl: "https://cdn.grounds.ph/a.png",
                    },
                ]
            }
            return []
        }

        const result = await moderation.getPendingCommunityPosts(1, 20)

        expect(result.total).toBe(1)
        expect(result.posts).toHaveLength(1)
        expect(result.posts[0].author).toEqual({
            id: "user-1",
            displayName: "Alice",
            username: "alice",
            avatarUrl: "https://cdn.grounds.ph/a.png",
        })
        const dataQuery = records.find(
            (record) => record.kind === "select" && selections(record).includes("authorDisplayName")
        )
        expect(dataQuery?.from).toBe(blogPosts)
        expect(dataQuery?.joins).toEqual([user])
    })

    it("counts pending, approved and rejected posts through the user join", async () => {
        const counts = [3, 4, 5]
        respond = (record) => {
            if (isAdminQuery(record)) return [{ role: "moderator" }]
            if (record.kind === "select" && selections(record).includes("count")) {
                return [{ count: counts.shift() }]
            }
            return []
        }

        const stats = await moderation.getModerationStats()

        expect(stats).toEqual({ pending: 3, approved: 4, rejected: 5 })
        const countQueries = records.filter(
            (record) => record.kind === "select" && selections(record).includes("count")
        )
        expect(countQueries).toHaveLength(3)
        for (const query of countQueries) {
            expect(query.from).toBe(blogPosts)
            expect(query.joins).toEqual([user])
        }
    })
})

describe("review joins and the review-side passport write", () => {
    it("returns recent reviews with the author joined from user", async () => {
        const createdAt = new Date("2026-12-02T00:00:00Z")
        respond = (record) => {
            if (
                record.kind === "select" &&
                record.from === reviews &&
                selections(record).includes("authorDisplayName")
            ) {
                return [
                    {
                        id: "review-1",
                        rating: 5,
                        comment: "Great",
                        createdAt,
                        authorDisplayName: "Alice",
                        authorUsername: "alice",
                        authorAvatarUrl: "https://cdn.grounds.ph/a.png",
                        cafeName: "Cafe",
                        cafeSlug: "cafe",
                        cafeThumbnail: null,
                    },
                ]
            }
            return []
        }

        const results = await review.getRecentReviews(6)

        expect(results).toEqual([
            {
                id: "review-1",
                rating: 5,
                comment: "Great",
                created_at: createdAt.toISOString(),
                author: {
                    display_name: "Alice",
                    username: "alice",
                    avatar_url: "https://cdn.grounds.ph/a.png",
                },
                cafe: { name: "Cafe", slug: "cafe", thumbnail: null },
            },
        ])
        const authorJoin = records.find(
            (record) =>
                record.kind === "select" &&
                selections(record).includes("authorDisplayName")
        )
        expect(authorJoin?.from).toBe(reviews)
        expect(authorJoin?.joins).toContain(user)
    })

    it("writes the visited passport update to the user table", async () => {
        respond = (record) => {
            if (record.kind === "insert" && record.table === reviews) {
                return [{ id: "review-1" }]
            }
            if (record.kind === "select") {
                if (record.from === reviews) return []
                if (record.from === user && selections(record).includes("passport")) {
                    return [
                        {
                            passport: {
                                visited_ids: [],
                                wishlist_ids: [],
                                favorite_ids: [],
                            },
                        },
                    ]
                }
            }
            return []
        }

        const result = await review.createReview("cafe-1", 5, "Good")

        expect(result.success).toBe(true)
        const update = records.find(
            (record) => record.kind === "update" && record.table === user
        )
        expect(update).toBeDefined()
        expect(update?.set).toMatchObject({
            passport: {
                visited_ids: ["cafe-1"],
            },
        })
        const profileUpdate = records.find(
            (record) =>
                record.kind === "update" &&
                record.table !== user &&
                record.table !== reviews &&
                record.table !== cafes &&
                record.table !== widgetSnapshots
        )
        expect(profileUpdate).toBeUndefined()
    })
})

describe("mall verification submitter joins", () => {
    const verificationRow = {
        id: "verification-1",
        cafeId: "cafe-1",
        submittedBy: "user-1",
        verificationType: "owner",
        proofDocumentUrl: null,
        proofDocumentUrls: null,
        contractStartDate: null,
        contractEndDate: null,
        linkedBranchId: null,
        notes: null,
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
        adminNotes: null,
        createdAt: new Date("2026-12-03T00:00:00Z"),
        updatedAt: new Date("2026-12-03T00:00:00Z"),
    }
    const cafeRow = {
        id: "cafe-1",
        name: "Cafe",
        slug: "cafe",
        thumbnail: null,
        addressDisplay: "Address",
        cityMunicipality: "City",
        province: "Province",
        isMallCafe: true,
        mallVerificationStatus: "pending",
    }
    const submitter = {
        id: "user-1",
        username: "alice",
        displayName: "Alice",
        avatarUrl: "https://cdn.grounds.ph/a.png",
    }

    it("returns the pending queue with submitter fields joined from user", async () => {
        respond = (record) => {
            if (
                record.kind === "select" &&
                record.from === mallCafeVerifications
            ) {
                return [
                    {
                        verification: verificationRow,
                        cafe: cafeRow,
                        submittedByUser: submitter,
                    },
                ]
            }
            return []
        }

        const result = await mallCafe.getPendingMallVerifications()

        expect(result.success).toBe(true)
        expect(result.verifications?.[0].submittedByUser).toEqual(submitter)
        const query = records.find((record) => record.from === mallCafeVerifications)
        expect(query?.joins).toEqual([cafes, user])
    })

    it("returns a cafe's latest verification with submitter joined from user", async () => {
        respond = (record) => {
            if (record.kind !== "select") return []
            if (record.from === cafes) {
                return [{ id: "cafe-1", ownerIds: ["user-1"], contributorId: null }]
            }
            if (record.from === mallCafeVerifications) {
                return [
                    {
                        verification: verificationRow,
                        cafe: cafeRow,
                        submittedByUser: submitter,
                    },
                ]
            }
            return []
        }

        const result = await mallCafe.getMallVerificationByCafeId("cafe-1")

        expect(result.success).toBe(true)
        expect(result.verification?.submittedByUser).toEqual(submitter)
        const query = records.find((record) => record.from === mallCafeVerifications)
        expect(query?.joins).toEqual([cafes, user])
    })
})

describe("blog report joins", () => {
    it("returns blog reports with the reporter joined from user", async () => {
        const createdAt = new Date("2026-12-04T00:00:00Z")
        respond = (record) => {
            if (isAdminQuery(record)) return [{ role: "moderator" }]
            if (record.kind !== "select") return []
            const keys = selections(record)
            if (keys.includes("count")) return [{ count: 1 }]
            if (record.from === blogReports && keys.includes("reporterDisplayName")) {
                return [
                    {
                        id: "report-1",
                        blogPostId: "post-1",
                        reporterId: "user-1",
                        reason: "spam",
                        details: null,
                        status: "pending",
                        reviewedBy: null,
                        reviewedAt: null,
                        adminNotes: null,
                        createdAt,
                        postId: "post-1",
                        postTitle: "Post",
                        postSlug: "post",
                        postAuthorId: "author-1",
                        postStatus: "published",
                        reporterDisplayName: "Alice",
                        reporterUsername: "alice",
                    },
                ]
            }
            return []
        }

        const result = await blogReport.getBlogReports({ page: 1, pageSize: 20 })

        expect(result.total).toBe(1)
        expect(result.reports[0].reporter).toEqual({
            id: "user-1",
            display_name: "Alice",
            username: "alice",
        })
        const query = records.find(
            (record) =>
                record.kind === "select" &&
                selections(record).includes("reporterDisplayName")
        )
        expect(query?.from).toBe(blogReports)
        expect(query?.joins).toEqual([blogPosts, user])
    })

    it("notifies with the reporter name read from user", async () => {
        respond = (record) => {
            if (record.kind === "insert" && record.table === blogReports) return []
            if (record.kind !== "select") return []
            if (record.from === blogPosts) {
                return [
                    {
                        id: "post-1",
                        authorId: "author-1",
                        status: "published",
                        title: "Post",
                        slug: "post",
                    },
                ]
            }
            if (record.from === blogReports) return []
            if (record.from === user && selections(record).includes("displayName")) {
                return [{ displayName: "Alice", username: "alice" }]
            }
            return []
        }

        const result = await blogReport.reportBlogPost({
            blog_post_id: "post-1",
            reason: "spam",
        })

        expect(result.success).toBe(true)
        expect(notifyCalls).toHaveLength(1)
        expect(notifyCalls[0][2]).toBe("Alice (@alice)")
        const reporterQuery = records.find(
            (record) =>
                record.kind === "select" &&
                record.from === user &&
                selections(record).includes("displayName")
        )
        expect(reporterQuery).toBeDefined()
    })
})

describe("global search", () => {
    it("searches public user names and usernames and excludes private profiles at the query level", async () => {
        respond = (record) => {
            if (record.kind !== "select") return []
            if (record.from === user) {
                return [
                    {
                        id: "user-1",
                        username: "alice",
                        displayName: "Alice Public",
                        avatarUrl: "https://cdn.grounds.ph/a.png",
                        isPrivate: false,
                    },
                    {
                        id: "user-2",
                        username: "alice_null",
                        displayName: "Alice Null Private",
                        avatarUrl: null,
                        isPrivate: null,
                    },
                ]
            }
            return []
        }

        const results = await search.globalSearch("alice")
        const userResults = results.filter((result) => result.type === "user")

        expect(userResults).toEqual([
            {
                id: "user-user-1",
                type: "user",
                title: "Alice Public",
                subtitle: "@alice",
                href: "/profile/alice",
                imageUrl: "https://cdn.grounds.ph/a.png",
                priority: 70,
                isPrivate: false,
            },
            {
                id: "user-user-2",
                type: "user",
                title: "Alice Null Private",
                subtitle: "@alice_null",
                href: "/profile/alice_null",
                imageUrl: undefined,
                priority: 70,
                isPrivate: undefined,
            },
        ])
        const userQuery = records.find(
            (record) => record.kind === "select" && record.from === user
        )
        expect(userQuery).toBeDefined()
        expect(userQuery?.joins).toEqual([])
        expect(selections(userQuery!)).toEqual([
            "id",
            "username",
            "displayName",
            "avatarUrl",
            "isPrivate",
        ])

        const rendered = new PgDialect().sqlToQuery(userQuery!.whereCondition!)
        expect(rendered.sql).toContain('"user"."username" ilike $1')
        expect(rendered.sql).toContain('"user"."name" ilike $2')
        expect(rendered.sql).toContain('"user"."is_private" is null')
        expect(rendered.sql).toContain('"user"."is_private" = $3')
        expect(rendered.params).toEqual(["%alice%", "%alice%", false])
    })
})

describe("audit log joins and per-person counts", () => {
    it("returns system logs with the user join from the user table", async () => {
        const createdAt = new Date("2026-12-05T00:00:00Z")
        const userInfo = {
            username: "alice",
            displayName: "Alice",
            avatarUrl: "https://cdn.grounds.ph/a.png",
        }
        respond = (record) => {
            if (record.kind !== "select") return []
            const keys = selections(record)
            if (keys.includes("count")) return [{ count: 1 }]
            if (keys.includes("user")) {
                return [
                    {
                        id: "log-1",
                        userId: "user-1",
                        action: "create",
                        entityType: "cafe",
                        entityId: "cafe-1",
                        beforeValue: null,
                        afterValue: null,
                        userAgent: null,
                        metadata: null,
                        createdAt,
                        user: userInfo,
                    },
                ]
            }
            return []
        }

        const result = await systemLogActions.getSystemLogs({}, 1, 50)

        expect(result.total).toBe(1)
        expect(result.logs[0].user).toEqual(userInfo)
        const logsQuery = records.find(
            (record) => record.kind === "select" && selections(record).includes("user")
        )
        expect(logsQuery?.from).toBe(systemLogs)
        expect(logsQuery?.joins).toEqual([user])
    })

    it("counts logs per person through the user join", async () => {
        respond = (record) => {
            if (record.kind !== "select") return []
            const keys = selections(record)
            if (keys.includes("username")) {
                return [{ userId: "user-1", username: "alice", count: 4 }]
            }
            if (keys.includes("action")) return [{ action: "create", count: 2 }]
            if (keys.includes("entityType")) return [{ entityType: "cafe", count: 3 }]
            if (keys.includes("date")) return [{ date: "2026-12-01", count: 1 }]
            if (keys.includes("count")) return [{ count: 10 }]
            return []
        }

        const stats = await systemLogActions.getSystemLogStats(30)

        expect(stats.logsByUser).toEqual([
            { userId: "user-1", username: "alice", count: 4 },
        ])
        const byUserQuery = records.find(
            (record) => record.kind === "select" && selections(record).includes("username")
        )
        expect(byUserQuery?.from).toBe(systemLogs)
        expect(byUserQuery?.joins).toEqual([user])
        expect(byUserQuery?.grouped).toEqual([systemLogs.userId, user.username])
    })
})
