import { describe, it, expect, beforeEach, mock } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { getTableName } from "drizzle-orm"
import { profiles } from "@/db/schema"
import { user as authUser } from "@/db/schema/auth"

type FixtureRow = Record<string, unknown>
type Selection = Record<string, unknown>

let currentUser: { id: string; role?: string } | null = null
let queryLog: { selection?: Selection; tables: unknown[] }[] = []
let queuedResponses: FixtureRow[][] = []
let responseIndex = 0

function columnValue(selectionKey: string, value: unknown, row: FixtureRow): unknown {
    const column = value as { name?: string; table?: unknown }
    if (column && typeof column.name === "string" && column.table) {
        const tableName = getTableName(column.table as never)
        const scoped = `${tableName}.${column.name}`
        if (scoped in row) return row[scoped]
        if (column.name in row) return row[column.name]
        return undefined
    }
    if (selectionKey in row) return row[selectionKey]
    return value
}

function makeSelectBuilder(selection?: Selection) {
    const entry = { selection, tables: [] as unknown[] }
    queryLog.push(entry)
    const response = queuedResponses[responseIndex++] ?? []

    const builder = {
        from(table: unknown) {
            entry.tables.push(table)
            return builder
        },
        innerJoin(table: unknown) {
            entry.tables.push(table)
            return builder
        },
        leftJoin(table: unknown) {
            entry.tables.push(table)
            return builder
        },
        where() {
            return builder
        },
        orderBy() {
            return builder
        },
        limit() {
            return builder
        },
        offset() {
            return builder
        },
        then(
            onFulfilled?: (value: unknown) => unknown,
            onRejected?: (reason: unknown) => unknown
        ) {
            const rows = response.map((row) => {
                if (!selection) return { ...row }
                const mapped: Record<string, unknown> = {}
                for (const [key, value] of Object.entries(selection)) {
                    mapped[key] = columnValue(key, value, row)
                }
                return mapped
            })
            return Promise.resolve(rows).then(onFulfilled, onRejected)
        },
    }
    return builder
}

mock.module("next/cache", () => ({
    revalidatePath: () => {},
}))

mock.module("next/headers", () => ({
    headers: () =>
        Promise.resolve({
            get: () => null,
        }),
}))

mock.module("@/lib/auth", () => ({
    getCurrentUser: () => Promise.resolve(currentUser),
    auth: { api: { getSession: () => Promise.resolve(null) } },
}))

mock.module("@/db", () => ({
    db: {
        select: (selection?: Selection) => makeSelectBuilder(selection),
        insert: () => ({
            values: () => ({
                returning: () => Promise.resolve([]),
            }),
        }),
        update: () => ({
            set: () => ({
                where: () => Promise.resolve({}),
            }),
        }),
        delete: () => ({
            where: () => Promise.resolve({}),
        }),
    },
}))

const social = await import("../social")
const blog = await import("../blog")
const events = await import("../events")

function queue(...responses: FixtureRow[][]) {
    queuedResponses = responses
    responseIndex = 0
}

function tablesUsed() {
    return queryLog.flatMap((entry) => entry.tables)
}

function expectNoProfileTable() {
    const names = tablesUsed().map((table) => getTableName(table as never))
    expect(names).not.toContain("profiles")
    expect(tablesUsed()).not.toContain(profiles)
    expect(tablesUsed()).toContain(authUser)
}

const blogPostRow: FixtureRow = {
    "blog_posts.id": "post-1",
    "blog_posts.title": "Morning Brew",
    "blog_posts.slug": "morning-brew",
    "blog_posts.excerpt": "A short excerpt",
    "blog_posts.content": "Body copy",
    "blog_posts.blocks": [],
    "blog_posts.rejection_reason": null,
    "blog_posts.rejected_by": null,
    "blog_posts.rejected_at": null,
    "blog_posts.cover_image": null,
    "blog_posts.author_id": "author-1",
    "blog_posts.cafe_id": null,
    "blog_posts.category": "community",
    "blog_posts.status": "published",
    "blog_posts.tags": [],
    "blog_posts.images": [],
    "blog_posts.tagged_cafe_ids": [],
    "blog_posts.crawl_id": null,
    "blog_posts.featured": false,
    "blog_posts.views_count": 0,
    "blog_posts.published_at": new Date("2026-01-01T00:00:00Z"),
    "blog_posts.created_at": new Date("2026-01-01T00:00:00Z"),
    "blog_posts.updated_at": new Date("2026-01-01T00:00:00Z"),
}

const eventRow: FixtureRow = {
    "events.id": "event-1",
    "events.title": "Cupping Night",
    "events.description": "Taste coffee",
    "events.start_date": new Date("2026-02-01T10:00:00Z"),
    "events.end_date": null,
    "events.location_name": "Cafe One",
    "events.address": "1 Main St",
    "events.city": "Cebu",
    "events.province": "Cebu",
    "events.region": "Central Visayas",
    "events.cafe_id": null,
    "events.image_url": null,
    "events.ticket_link": "https://example.com/tickets",
    "events.is_national": false,
    "events.status": "published",
    "events.created_by": "creator-1",
    "events.created_at": new Date("2026-01-01T00:00:00Z"),
    "events.updated_at": new Date("2026-01-01T00:00:00Z"),
}

describe("identity cut-over: social, blog and events", () => {
    beforeEach(() => {
        queryLog = []
        queuedResponses = []
        responseIndex = 0
        currentUser = null
    })

    it("keeps every action in social, blog and events off the profile table", () => {
        for (const file of ["social.ts", "blog.ts", "events.ts"]) {
            const source = readFileSync(
                path.join(process.cwd(), "app/api/actions", file),
                "utf8"
            )
            expect(source).not.toMatch(/\bprofiles\b/)
        }
    })

    it("returns the same pending follow request rows", async () => {
        currentUser = { id: "target-1" }
        queue([
            {
                "follow_requests.id": "req-1",
                "follow_requests.requester_id": "requester-1",
                "follow_requests.created_at": new Date("2026-01-02T00:00:00Z"),
                "user.username": "alice",
                "user.name": "Alice",
                "user.image": "https://img/alice.png",
            },
        ])

        const result = await social.getPendingFollowRequests()

        expectNoProfileTable()
        expect(result.requests).toEqual([
            {
                id: "req-1",
                requester: {
                    id: "requester-1",
                    username: "alice",
                    displayName: "Alice",
                    avatarUrl: "https://img/alice.png",
                },
                createdAt: "2026-01-02T00:00:00.000Z",
            },
        ])
    })

    it("returns the same follower rows", async () => {
        queue([
            {
                "user.id": "follower-1",
                "user.username": "alice",
                "user.name": "Alice",
                "user.image": "https://img/alice.png",
                "user.is_private": false,
            },
        ])

        const result = await social.getFollowers("target-1", 50, 0, "target-1")

        expectNoProfileTable()
        expect(result.users).toEqual([
            {
                id: "follower-1",
                username: "alice",
                displayName: "Alice",
                avatarUrl: "https://img/alice.png",
                isPrivate: false,
            },
        ])
    })

    it("returns the same following rows", async () => {
        queue([
            {
                "user.id": "following-1",
                "user.username": "bob",
                "user.name": "Bob",
                "user.image": null,
                "user.is_private": false,
            },
        ])

        const result = await social.getFollowing("target-1", 50, 0, "target-1")

        expectNoProfileTable()
        expect(result.users).toEqual([
            {
                id: "following-1",
                username: "bob",
                displayName: "Bob",
                avatarUrl: null,
                isPrivate: false,
            },
        ])
    })

    it("returns the same following feed rows", async () => {
        currentUser = { id: "viewer-1" }
        queue(
            [{ "user_follows.following_id": "u1" }],
            [
                {
                    "cafe_visits.id": "visit-1",
                    "cafe_visits.user_id": "u1",
                    "user.username": "alice",
                    "user.name": "Alice",
                    "user.image": "https://img/alice.png",
                    "cafe_visits.cafe_id": "cafe-1",
                    "cafes.name": "Cafe One",
                    "cafes.slug": "cafe-one",
                    "cafes.thumbnail": "thumb.png",
                    "cafe_visits.visited_at": new Date("2026-01-03T00:00:00Z"),
                    "cafe_visits.companions": ["u2"],
                },
            ],
            [
                {
                    "user.id": "u2",
                    "user.username": "bob",
                    "user.name": "Bob",
                    "user.image": null,
                },
            ]
        )

        const result = await social.getFollowedUsersCheckIns()

        expectNoProfileTable()
        expect(result.checkIns).toEqual([
            {
                id: "visit-1",
                userId: "u1",
                username: "alice",
                displayName: "Alice",
                avatarUrl: "https://img/alice.png",
                cafeId: "cafe-1",
                cafeName: "Cafe One",
                cafeSlug: "cafe-one",
                cafeThumbnail: "thumb.png",
                visitedAt: "2026-01-03T00:00:00.000Z",
                companions: [
                    {
                        id: "u2",
                        username: "bob",
                        displayName: "Bob",
                        avatarUrl: null,
                    },
                ],
            },
        ])
    })

    it("returns the same grouped landing feed rows", async () => {
        currentUser = { id: "viewer-1" }
        queue(
            [{ "user_follows.following_id": "u1" }],
            [
                {
                    "cafe_visits.id": "visit-1",
                    "cafe_visits.user_id": "u1",
                    "user.username": "alice",
                    "user.name": "Alice",
                    "user.image": "https://img/alice.png",
                    "cafe_visits.cafe_id": "cafe-1",
                    "cafes.name": "Cafe One",
                    "cafes.slug": "cafe-one",
                    "cafes.thumbnail": null,
                    "cafe_visits.visited_at": new Date("2026-01-03T00:00:00Z"),
                    "cafe_visits.companions": null,
                },
            ]
        )

        const result = await social.getLandingFeedGroupedByCafe()

        expectNoProfileTable()
        expect(result.groupedCheckIns).toEqual([
            {
                cafeId: "cafe-1",
                cafeName: "Cafe One",
                cafeSlug: "cafe-one",
                cafeThumbnail: null,
                latestVisitedAt: "2026-01-03T00:00:00.000Z",
                visitors: [
                    {
                        id: "u1",
                        username: "alice",
                        displayName: "Alice",
                        avatarUrl: "https://img/alice.png",
                    },
                ],
                visitorCount: 1,
            },
        ])
    })

    it("returns the same blog author names and avatars for published posts", async () => {
        queue(
            [blogPostRow],
            [{ count: 1 }],
            [
                {
                    "user.id": "author-1",
                    "user.username": "writer",
                    "user.name": "Alice Writer",
                    "user.image": "https://img/author.png",
                },
            ]
        )

        const result = await blog.getPublishedBlogPosts()

        expectNoProfileTable()
        expect(result.posts).toHaveLength(1)
        expect(result.posts[0].author).toEqual({
            id: "author-1",
            display_name: "Alice Writer",
            avatar_url: "https://img/author.png",
            username: "writer",
        })
    })

    it("returns the same blog author names and avatars for a single post", async () => {
        queue(
            [blogPostRow],
            [
                {
                    "user.id": "author-1",
                    "user.username": "writer",
                    "user.name": "Alice Writer",
                    "user.image": "https://img/author.png",
                },
            ]
        )

        const result = await blog.getBlogPostBySlug("morning-brew")

        expectNoProfileTable()
        expect(result?.author).toEqual({
            id: "author-1",
            display_name: "Alice Writer",
            avatar_url: "https://img/author.png",
            username: "writer",
        })
    })

    it("returns the same event creator names and avatars in listings", async () => {
        queue(
            [eventRow],
            [{ count: 1 }],
            [
                {
                    "user.id": "creator-1",
                    "user.username": "host",
                    "user.name": "Event Creator",
                    "user.image": "https://img/creator.png",
                },
            ]
        )

        const result = await events.getEvents()

        expectNoProfileTable()
        expect(result.events).toHaveLength(1)
        expect(result.events[0].creator).toEqual({
            id: "creator-1",
            display_name: "Event Creator",
            avatar_url: "https://img/creator.png",
        })
    })

    it("returns the same event creator names and avatars for a single event", async () => {
        queue(
            [eventRow],
            [
                {
                    "user.id": "creator-1",
                    "user.username": "host",
                    "user.name": "Event Creator",
                    "user.image": "https://img/creator.png",
                },
            ]
        )

        const result = await events.getEvent("event-1")

        expectNoProfileTable()
        expect(result?.creator).toEqual({
            id: "creator-1",
            display_name: "Event Creator",
            avatar_url: "https://img/creator.png",
        })
    })
})
