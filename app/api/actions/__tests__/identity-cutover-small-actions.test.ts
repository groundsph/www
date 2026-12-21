import { describe, it, expect, beforeEach, mock } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { getTableName } from "drizzle-orm"
import {
    cafePageViews,
    cafes,
    collections,
    contributionLogs,
    menuItemSuggestions,
    supporterSubscriptions,
    user,
} from "@/db/schema"

/**
 * Ticket 14: the small action files' role gates and submitter/author lookups
 * read Better Auth's `user` table instead of the old `profiles` shadow table.
 */

const BATCH_FILES = [
    "app/api/actions/contributions.ts",
    "app/api/actions/claim-supporter.ts",
    "app/api/actions/menu-suggestions.ts",
    "app/api/actions/badges.ts",
    "app/api/actions/cafe-edit-permission.ts",
    "app/api/actions/collection.ts",
    "app/api/actions/api-keys.ts",
    "app/api/actions/menu-ocr.ts",
    "app/api/actions/site-analytics.ts",
    "app/api/actions/submit.ts",
]

interface SelectRecord {
    selection?: Record<string, unknown>
    table?: unknown
    joins: Array<{ kind: "left" | "inner"; table: unknown; condition?: unknown }>
    limit?: number
}

interface InsertRecord {
    table: unknown
    rows: unknown
}

interface UpdateRecord {
    table: unknown
    set?: Record<string, unknown>
}

let currentUser: { id: string; role?: string | null } | null = null
let selectResponder: (record: SelectRecord) => unknown[] = () => []
let insertResponder: (record: InsertRecord) => unknown = () => []
let selects: SelectRecord[] = []
let inserts: InsertRecord[] = []
let updates: UpdateRecord[] = []
let deletes: Array<{ table: unknown }> = []

let mockModeratorRegions: string[] = []
let mockCookie: string | null = null
let mockIsCafeOwner = false
let mockCanWriteMenuDirectly = false
let mockCafe = { id: "cafe-1", name: "Kape Lolo", slug: "kape-lolo" }

const notifyCalls: Array<{ kind: string; args: unknown[] }> = []
const backfillCalls: Array<{ options?: unknown }> = []
const listApiKeysCalls: unknown[] = []

function tableNameOf(table: unknown): string | undefined {
    if (!table) return undefined
    try {
        return getTableName(table as never)
    } catch {
        return undefined
    }
}

function makeSelectBuilder(selection?: Record<string, unknown>) {
    const record: SelectRecord = { selection, joins: [] }
    selects.push(record)

    const resolveRows = () => Promise.resolve(selectResponder(record))
    const builder: Record<string, unknown> = {}
    builder.from = (table: unknown) => {
        record.table = table
        return builder
    }
    builder.leftJoin = (table: unknown, condition?: unknown) => {
        record.joins.push({ kind: "left", table, condition })
        return builder
    }
    builder.innerJoin = (table: unknown, condition?: unknown) => {
        record.joins.push({ kind: "inner", table, condition })
        return builder
    }
    builder.where = () => builder
    builder.orderBy = () => builder
    builder.groupBy = () => builder
    builder.having = () => builder
    builder.offset = () => builder
    builder.limit = (limit: number) => {
        record.limit = limit
        return builder
    }
    builder.then = (
        onFulfilled?: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown
    ) => resolveRows().then(onFulfilled, onRejected)
    builder.catch = (onRejected?: (reason: unknown) => unknown) =>
        resolveRows().catch(onRejected)
    builder.finally = (onFinally?: () => void) => resolveRows().finally(onFinally)
    return builder
}

mock.module("next/headers", () => ({
    headers: () =>
        Promise.resolve({
            get: (key: string) =>
                key === "host"
                    ? "localhost:3000"
                    : key === "cookie"
                      ? mockCookie
                      : null,
        }),
}))

mock.module("next/cache", () => ({
    revalidatePath: () => {},
    revalidateTag: () => {},
}))

mock.module("@/lib/auth", () => ({
    getCurrentUser: () => Promise.resolve(currentUser),
    auth: {
        api: {
            getSession: () =>
                Promise.resolve(currentUser ? { user: currentUser } : null),
            listApiKeys: (...args: unknown[]) => {
                listApiKeysCalls.push(args)
                return Promise.resolve([])
            },
            createApiKey: () => Promise.resolve({ key: "key-1" }),
            deleteApiKey: () => Promise.resolve(undefined),
        },
    },
}))

mock.module("@/utils/moderation/region-access", () => ({
    getModeratorRegionsForCurrentUser: async () => mockModeratorRegions,
    normalizeRegions: (regions?: string[] | null) => regions ?? [],
    canAccessRegion: () => true,
}))

mock.module("@/utils/owner/cafe-ownership", () => ({
    isCafeOwner: async () => mockIsCafeOwner,
}))

mock.module("@/utils/badges/badge-logic", () => ({
    checkAndAwardBadges: async () => [],
    awardMapUsageBadge: async () => ({ awarded: false }),
    backfillBadgesForAllUsersInternal: async (options?: unknown) => {
        backfillCalls.push({ options })
        return { success: true, usersProcessed: 0, badgesAwarded: 0, errors: [] }
    },
}))

mock.module("@/utils/cafe-routes", () => ({
    revalidateCafePages: async () => {},
    revalidateCafeIndex: () => {},
}))

mock.module("@/utils/ai/menu-ocr", () => ({
    extractMenuItemsFromImage: async () => ({ items: [] }),
    normalizeSizeOptions: () => [],
}))

mock.module("@/utils/menu/trusted-menu-write", () => ({
    canWriteMenuDirectly: async () => mockCanWriteMenuDirectly,
}))

mock.module("@/app/api/actions/price-level", () => ({
    recalculatePriceLevel: async () => {},
}))

mock.module("@/utils/contribution-logging", () => ({
    logContribution: async () => {},
}))

mock.module("@/app/api/actions/notify", () => ({
    notifyDiscord: (...args: unknown[]) => {
        notifyCalls.push({ kind: "cafe", args })
        return Promise.resolve()
    },
    notifyDiscordCritical: (...args: unknown[]) => {
        notifyCalls.push({ kind: "critical", args })
        return Promise.resolve()
    },
    notifyDiscordMenuScanBatch: (...args: unknown[]) => {
        notifyCalls.push({ kind: "menu-scan", args })
        return Promise.resolve()
    },
    notifyDiscordMenuSuggestion: (...args: unknown[]) => {
        notifyCalls.push({ kind: "menu-suggestion", args })
        return Promise.resolve()
    },
}))

mock.module("@/db", () => ({
    db: {
        select: (selection?: Record<string, unknown>) => makeSelectBuilder(selection),
        insert: (table: unknown) => ({
            values: (rows: unknown) => {
                const record: InsertRecord = { table, rows }
                inserts.push(record)
                const result = Promise.resolve(insertResponder(record)) as Promise<unknown> & {
                    returning: (selection?: unknown) => Promise<unknown>
                }
                result.returning = () => Promise.resolve(insertResponder(record))
                return result
            },
        }),
        update: (table: unknown) => ({
            set: (set: Record<string, unknown>) => ({
                where: () => {
                    updates.push({ table, set })
                    return Promise.resolve(undefined)
                },
            }),
        }),
        delete: (table: unknown) => ({
            where: () => {
                deletes.push({ table })
                return Promise.resolve(undefined)
            },
        }),
        query: {
            cafes: {
                findFirst: async () => mockCafe,
            },
        },
        execute: async () => [],
    },
}))

const contributions = await import("../contributions")
const claimSupporter = await import("../claim-supporter")
const menuSuggestions = await import("../menu-suggestions")
const badges = await import("../badges")
const cafeEditPermission = await import("../cafe-edit-permission")
const collection = await import("../collection")
const apiKeys = await import("../api-keys")
const menuOcr = await import("../menu-ocr")
const siteAnalytics = await import("../site-analytics")
const submit = await import("../submit")

function resetLogs() {
    selects = []
    inserts = []
    updates = []
    deletes = []
    notifyCalls.length = 0
    backfillCalls.length = 0
    listApiKeysCalls.length = 0
}

function expectNoProfileQueries() {
    for (const query of selects) {
        expect(tableNameOf(query.table)).not.toBe("profiles")
        for (const join of query.joins) {
            expect(tableNameOf(join.table)).not.toBe("profiles")
        }
    }
    for (const insert of inserts) expect(tableNameOf(insert.table)).not.toBe("profiles")
    for (const update of updates) expect(tableNameOf(update.table)).not.toBe("profiles")
    for (const deletion of deletes) expect(tableNameOf(deletion.table)).not.toBe("profiles")
}

function userQueries(): SelectRecord[] {
    return selects.filter((query) => query.table === user)
}

beforeEach(() => {
    resetLogs()
    currentUser = null
    selectResponder = () => []
    insertResponder = () => []
    mockModeratorRegions = []
    mockCookie = null
    mockIsCafeOwner = false
    mockCanWriteMenuDirectly = false
    mockCafe = { id: "cafe-1", name: "Kape Lolo", slug: "kape-lolo" }
})

describe("cut-over: no small action references the profile table", () => {
    for (const file of BATCH_FILES) {
        it(`${file} has no profile-table reference`, () => {
            const source = readFileSync(path.join(process.cwd(), file), "utf8")
            expect(source).not.toMatch(/\bprofiles\b/)
        })
    }
})

describe("cut-over: role gates read the user table", () => {
    it("badges.backfillBadgesForAllUsers lets only admins backfill", async () => {
        currentUser = { id: "admin-1" }
        selectResponder = (record) => (record.table === user ? [{ role: "admin" }] : [])

        const allowed = await badges.backfillBadgesForAllUsers()

        expect(allowed).toEqual({
            success: true,
            usersProcessed: 0,
            badgesAwarded: 0,
            errors: [],
        })
        expect(backfillCalls).toHaveLength(1)
        expect(userQueries()).toHaveLength(1)
        expect(userQueries()[0].selection?.role).toBe(user.role)
        expectNoProfileQueries()

        resetLogs()
        currentUser = { id: "user-1" }
        selectResponder = (record) => (record.table === user ? [{ role: "user" }] : [])

        const denied = await badges.backfillBadgesForAllUsers()

        expect(denied.success).toBe(false)
        expect(denied.errors).toContain("Unauthorized - Admin only")
        expect(backfillCalls).toHaveLength(0)
        expect(userQueries()[0].selection?.role).toBe(user.role)
        expectNoProfileQueries()
    })

    it("cafe-edit-permission resolves admin and moderator from user", async () => {
        currentUser = { id: "admin-1" }
        selectResponder = (record) =>
            record.table === user ? [{ role: "admin" }] : []

        expect(await cafeEditPermission.getCafeEditPermission("cafe-1")).toEqual({
            canEdit: true,
            role: "admin",
        })
        expect(userQueries()[0].selection?.role).toBe(user.role)
        expectNoProfileQueries()

        resetLogs()
        currentUser = { id: "mod-1" }
        selectResponder = (record) =>
            record.table === user ? [{ role: "moderator" }] : []
        mockModeratorRegions = []

        expect(await cafeEditPermission.getCafeEditPermission("cafe-1")).toEqual({
            canEdit: true,
            role: "moderator",
        })
        expect(userQueries()[0].selection?.role).toBe(user.role)
        expectNoProfileQueries()
    })

    it("api-keys gate resolves admin, moderator and user from user", async () => {
        for (const [role, allowed] of [
            ["admin", true],
            ["moderator", true],
            ["user", false],
        ] as const) {
            resetLogs()
            currentUser = { id: `${role}-1` }
            selectResponder = (record) =>
                record.table === user ? [{ role }] : []

            const result = await apiKeys.listApiKeys()

            expect(result.success).toBe(allowed)
            if (!allowed) expect(result.error).toBe("Not authorized")
            expect(userQueries()[0].selection?.role).toBe(user.role)
            expectNoProfileQueries()
        }
    })

    it("site-analytics gate resolves admin and user from user", async () => {
        currentUser = { id: "admin-1" }
        selectResponder = (record) => {
            if (record.table === user) return [{ role: "admin" }]
            if (record.table === cafePageViews) return []
            return []
        }

        const adminResult = await siteAnalytics.getSiteAnalytics(7)

        expect(adminResult).not.toBeNull()
        expect(adminResult?.totalViews).toBe(0)
        expect(userQueries()[0].selection?.role).toBe(user.role)
        expectNoProfileQueries()

        resetLogs()
        currentUser = { id: "user-1" }
        selectResponder = (record) =>
            record.table === user ? [{ role: "user" }] : []

        expect(await siteAnalytics.getSiteAnalytics(7)).toBeNull()
        expect(userQueries()[0].selection?.role).toBe(user.role)
        expectNoProfileQueries()
    })
})

describe("cut-over: author and submitter lookups read the user table", () => {
    it("contributions joins the author from user", async () => {
        selectResponder = (record) =>
            record.table === contributionLogs
                ? [
                      {
                          id: "log-1",
                          userId: "user-1",
                          cafeId: "cafe-1",
                          actionType: "EDIT",
                          details: {},
                          createdAt: new Date("2026-01-01T00:00:00Z"),
                          authorId: "user-1",
                          authorUsername: "alice",
                          authorDisplayName: "Alice",
                          authorAvatarUrl: "https://cdn.example/alice.png",
                      },
                  ]
                : []

        const rows = await contributions.getCafeContributions("cafe-1")

        expect(rows[0].author).toEqual({
            id: "user-1",
            username: "alice",
            display_name: "Alice",
            avatar_url: "https://cdn.example/alice.png",
        })
        const query = selects.find((q) => q.table === contributionLogs)
        expect(query?.joins.map((j) => j.table)).toContain(user)
        expect(query?.selection?.authorId).toBe(user.id)
        expect(query?.selection?.authorUsername).toBe(user.username)
        expect(query?.selection?.authorDisplayName).toBe(user.name)
        expect(query?.selection?.authorAvatarUrl).toBe(user.image)
        expectNoProfileQueries()
    })

    it("collections joins the author from user", async () => {
        selectResponder = (record) =>
            record.table === collections
                ? [
                      {
                          id: "col-1",
                          userId: "user-1",
                          title: "Coffee stops",
                          slug: "coffee-stops",
                          description: null,
                          coverImage: null,
                          items: [],
                          itemCount: 0,
                          isPublic: true,
                          viewsCount: 1,
                          likesCount: 0,
                          savesCount: 0,
                          createdAt: new Date("2026-01-01T00:00:00Z"),
                          updatedAt: new Date("2026-01-01T00:00:00Z"),
                          authorDisplayName: "Alice",
                          authorUsername: "alice",
                          authorAvatarUrl: "https://cdn.example/alice.png",
                      },
                  ]
                : []

        const result = await collection.getCollectionBySlug("coffee-stops")

        expect(result?.author).toEqual({
            id: "user-1",
            displayName: "Alice",
            username: "alice",
            avatarUrl: "https://cdn.example/alice.png",
        })
        const query = selects.find((q) => q.table === collections)
        expect(query?.joins.map((j) => j.table)).toContain(user)
        expect(query?.selection?.authorDisplayName).toBe(user.name)
        expect(query?.selection?.authorUsername).toBe(user.username)
        expect(query?.selection?.authorAvatarUrl).toBe(user.image)
        expectNoProfileQueries()
    })

    it("claim-supporter delegates to the API with the session cookie and email", async () => {
        currentUser = { id: "user-1" }
        mockCookie = "better-auth.session_token=abc"
        selectResponder = () => []

        const originalFetch = globalThis.fetch
        const calls: Array<{ url: string; init?: RequestInit }> = []
        const apiBaseBefore = process.env.API_BASE_URL
        const publicApiBefore = process.env.NEXT_PUBLIC_API_URL
        process.env.API_BASE_URL = "https://api.example.test"
        delete process.env.NEXT_PUBLIC_API_URL
        globalThis.fetch = (async (
            input: RequestInfo | URL,
            init?: RequestInit
        ) => {
            calls.push({ url: String(input), init })
            return new Response(
                JSON.stringify({
                    success: true,
                    already_supporter: false,
                    is_lifetime: false,
                    badge_awarded: true,
                    support_since: "2026-12-01T00:00:00.000Z",
                    supporter_expires_at: "2026-12-31T00:00:00.000Z",
                }),
                {
                    status: 200,
                    headers: { "content-type": "application/json" },
                }
            )
        }) as typeof fetch

        try {
            const result = await claimSupporter.claimSupporterStatus("alice@example.com")

            expect(result).toEqual({
                success: true,
                alreadySupporter: false,
                badgeAwarded: true,
                isLifetime: false,
            })
            expect(calls).toHaveLength(1)
            expect(calls[0].url).toBe(
                "https://api.example.test/v1/me/supporter/claim"
            )
            expect(calls[0].init?.method).toBe("POST")
            expect(new Headers(calls[0].init?.headers).get("cookie")).toBe(
                "better-auth.session_token=abc"
            )
            expect(JSON.parse(String(calls[0].init?.body))).toEqual({
                email: "alice@example.com",
            })

            // The System no longer reads or writes the supporter ledger.
            expect(selects).toHaveLength(0)
            expect(
                selects.filter((q) => q.table === supporterSubscriptions)
            ).toHaveLength(0)
            expect(updates).toHaveLength(0)
            expect(inserts).toHaveLength(0)
            expectNoProfileQueries()
        } finally {
            globalThis.fetch = originalFetch
            if (apiBaseBefore === undefined) delete process.env.API_BASE_URL
            else process.env.API_BASE_URL = apiBaseBefore
            if (publicApiBefore === undefined)
                delete process.env.NEXT_PUBLIC_API_URL
            else process.env.NEXT_PUBLIC_API_URL = publicApiBefore
        }
    })

    it("menu-ocr names the submitter from user when queuing a scan", async () => {
        currentUser = { id: "user-1" }
        mockCanWriteMenuDirectly = false
        selectResponder = (record) => {
            if (record.table === cafes) return [{ name: "Kape Lolo", slug: "kape-lolo" }]
            if (record.table === user) return [{ displayName: "Alice", username: "alice" }]
            return []
        }

        const result = await menuOcr.saveOcrMenuItems("cafe-1", [
            { name: "Americano", category: "Drinks", price: 120 },
        ])

        expect(result.success).toBe(true)
        expect(result.underReview).toBe(true)
        const userQuery = userQueries()[0]
        expect(userQuery?.selection?.displayName).toBe(user.name)
        expect(userQuery?.selection?.username).toBe(user.username)
        const scanCall = notifyCalls.find((call) => call.kind === "menu-scan")
        expect(scanCall?.args[2]).toBe("Alice")
        expectNoProfileQueries()
    })

    it("menu-suggestions names the submitter from user when notifying", async () => {
        currentUser = { id: "user-1" }
        selectResponder = (record) => {
            if (record.table === cafes) return [{ name: "Kape Lolo", slug: "kape-lolo" }]
            if (record.table === user) return [{ displayName: "Alice", username: "alice" }]
            return []
        }
        insertResponder = (record) =>
            record.table === menuItemSuggestions ? [{ id: "suggestion-1" }] : []

        const result = await menuSuggestions.submitMenuItemSuggestion(
            "cafe-1",
            "add",
            { name: "Latte", category: "Drinks", price: 100 }
        )

        expect(result).toEqual({ success: true, suggestionId: "suggestion-1" })
        const userQuery = userQueries()[0]
        expect(userQuery?.selection?.displayName).toBe(user.name)
        expect(userQuery?.selection?.username).toBe(user.username)
        const suggestionCall = notifyCalls.find(
            (call) => call.kind === "menu-suggestion"
        )
        expect(suggestionCall?.args[2]).toBe("Alice")
        expectNoProfileQueries()
    })

    it("submit reads the submitter from user for the Discord notice", async () => {
        currentUser = { id: "user-1" }
        selectResponder = (record) => {
            if (record.table === user) return [{ displayName: "Alice", username: "alice" }]
            return []
        }
        insertResponder = (record) =>
            record.table === cafes ? [{ id: "cafe-1", slug: "demo-cafe" }] : []

        const result = await submit.submitCafe(
            {
                name: "Demo Cafe",
                description: "",
                region: "NCR",
                province: "Metro Manila",
                city_municipality: "Manila",
                area: "",
                address_display: "123 Test Street",
                lat: 1,
                lng: 1,
                has_wifi: false,
                has_smoking: false,
                has_sockets: false,
                has_parking: false,
                has_aircon: false,
                is_pet_friendly: false,
                has_outdoor_seating: false,
                has_indoor_seating: false,
                has_restroom: false,
                has_bidet: false,
                has_non_dairy: false,
                has_decaf: false,
                milk_options: [],
                serves_food: false,
                is_work_friendly: false,
                price_level: "mid",
                coffee_style: null,
                payment_methods: "",
                specialty: [],
                tags: [],
                brew_methods: [],
                roaster: "",
                operating_hours: [],
                website_url: "",
                phone: "",
                email: "",
                socials: [],
                is_owner: false,
                is_hidden_gem: false,
                finding_hint: "",
                is_chain: false,
                is_halal_certified: false,
                straw_type: "",
                straw_type_other: "",
            },
            null,
            []
        )

        expect(result.success).toBe(true)
        const userQuery = userQueries()[0]
        expect(userQuery?.selection?.displayName).toBe(user.name)
        expect(userQuery?.selection?.username).toBe(user.username)
        const discordCall = notifyCalls.find((call) => call.kind === "cafe")
        expect(discordCall?.args[2]).toBe("Alice")
        expectNoProfileQueries()
    })
})
