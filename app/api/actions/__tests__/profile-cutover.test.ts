import { beforeEach, describe, expect, it, mock } from "bun:test"
import { readFileSync } from "fs"
import { join } from "path"
import { getTableName } from "drizzle-orm"
import { user, cafeVisits } from "@/db/schema"

type AnyTable = { [key: string]: unknown }

interface SelectState {
    table?: AnyTable
    where?: unknown
    joins: AnyTable[]
}

interface SelectContext {
    fields?: Record<string, unknown>
    table?: AnyTable
    joins: AnyTable[]
    params: unknown[]
}

const touchedTables: AnyTable[] = []
const updateLog: { table: AnyTable; values: Record<string, unknown>; params: unknown[] }[] = []
const insertLog: { table: AnyTable; values: Record<string, unknown> }[] = []
const updateUserActivityStatsCalls: string[] = []

let currentUser: { id: string; role?: string } | null = null
let passports: Record<string, Record<string, unknown>> = {}
let selectHandler: (context: SelectContext) => unknown[] = () => []

function collectParams(value: unknown, out: unknown[] = []): unknown[] {
    if (!value) return out
    const candidate = value as {
        constructor?: { name?: string }
        value?: unknown
        queryChunks?: unknown[]
    }
    if (candidate.constructor?.name === "Param") {
        out.push(candidate.value)
        return out
    }
    if (Array.isArray(value)) {
        for (const item of value) collectParams(item, out)
        return out
    }
    if (Array.isArray(candidate.queryChunks)) {
        for (const chunk of candidate.queryChunks) collectParams(chunk, out)
    }
    return out
}

function makeSelectBuilder(fields?: Record<string, unknown>) {
    const state: SelectState = { joins: [] }
    const builder: Record<string, unknown> = {
        from(table: AnyTable) {
            state.table = table
            touchedTables.push(table)
            return builder
        },
        where(condition: unknown) {
            state.where = condition
            return builder
        },
        innerJoin(table: AnyTable) {
            state.joins.push(table)
            touchedTables.push(table)
            return builder
        },
        leftJoin(table: AnyTable) {
            state.joins.push(table)
            touchedTables.push(table)
            return builder
        },
        groupBy() {
            return builder
        },
        orderBy() {
            return builder
        },
        limit() {
            return builder
        },
        as(alias: string) {
            return { __alias: alias }
        },
        then(onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
            try {
                const result = selectHandler({
                    fields,
                    table: state.table,
                    joins: state.joins,
                    params: collectParams(state.where),
                })
                return Promise.resolve(result).then(onFulfilled, onRejected)
            } catch (error) {
                return Promise.reject(error).then(onFulfilled, onRejected)
            }
        },
    }
    return builder
}

const mockDb = {
    select(fields?: Record<string, unknown>) {
        return makeSelectBuilder(fields)
    },
    update(table: AnyTable) {
        touchedTables.push(table)
        let values: Record<string, unknown> = {}
        return {
            set(nextValues: Record<string, unknown>) {
                values = nextValues
                return {
                    where(condition: unknown) {
                        const params = collectParams(condition)
                        updateLog.push({ table, values, params })
                        if (
                            table === user &&
                            values.passport &&
                            typeof params[0] === "string"
                        ) {
                            passports[params[0]] = values.passport as Record<string, unknown>
                        }
                        return Promise.resolve({ rowsAffected: 1 })
                    },
                }
            },
        }
    },
    insert(table: AnyTable) {
        touchedTables.push(table)
        return {
            values(nextValues: Record<string, unknown>) {
                insertLog.push({ table, values: nextValues })
                return Promise.resolve({})
            },
        }
    },
}

mock.module("@/lib/auth", () => ({
    getCurrentUser: async () => currentUser,
}))

mock.module("@/db", () => ({
    db: mockDb,
}))

mock.module("@/app/api/actions/admin", () => ({
    updateUserActivityStats: async (userId: string) => {
        updateUserActivityStatsCalls.push(userId)
    },
}))

mock.module("@/utils/badges/badge-logic", () => ({
    checkAndAwardBadges: async () => [],
}))

const refreshedWidgetUsers: string[][] = []
mock.module("@/utils/widgets/refresh", () => ({
    refreshWidgetSnapshotsForUsers: async (userIds: string[]) => {
        refreshedWidgetUsers.push([...userIds])
    },
    refreshWidgetSnapshotsForUser: async (userId: string) => {
        refreshedWidgetUsers.push([userId])
    },
}))

const {
    checkUsernameAvailability,
    updateProfile,
    updatePrivacySettings,
    getPrivacySettings,
    getProfileByUsername,
    toggleWishlist,
    toggleVisited,
    toggleFavorite,
    recordVisit,
    updateCheckIn,
} = await import("../profile")

const defaultPassport = () => ({
    visited_ids: [] as string[],
    visits: [] as { cafe_id: string; visited_at: string }[],
    wishlist_ids: [] as string[],
    favorite_ids: [] as string[],
})

function assertNoProfileTableTouched() {
    expect(touchedTables.some((table) => getTableName(table as never) === "profiles")).toBe(false)
    expect(updateLog.some((entry) => getTableName(entry.table as never) === "profiles")).toBe(false)
    expect(insertLog.some((entry) => getTableName(entry.table as never) === "profiles")).toBe(false)
}

beforeEach(() => {
    currentUser = { id: "u-main" }
    passports = {}
    touchedTables.length = 0
    updateLog.length = 0
    insertLog.length = 0
    updateUserActivityStatsCalls.length = 0
    refreshedWidgetUsers.length = 0
    selectHandler = () => []
})

describe("profile cutover", () => {
    it("has no profile action reference the profile table", () => {
        const source = readFileSync(
            join(process.cwd(), "app/api/actions/profile.ts"),
            "utf-8"
        )

        expect(source).not.toMatch(/\bprofiles\b/)
    })

    it("checks username availability on the authentication table", async () => {
        selectHandler = (context) => {
            expect(context.table).toBe(user)
            return []
        }

        const result = await checkUsernameAvailability("Alice", "u-main")

        expect(result).toEqual({ available: true })
        expect(touchedTables).toEqual([user])
        assertNoProfileTableTouched()
    })

    it("updates profile fields on the authentication table", async () => {
        const result = await updateProfile("u-main", {
            display_name: "Alice Updated",
            bio: "Hello",
            avatar_url: "https://cdn.grounds.ph/a.png",
            username: "new_alice",
            profile_completed: true,
            dietary_allergens: ["peanuts", "milk", "not-a-token"],
        })

        expect(result).toEqual({ success: true })
        expect(updateLog).toHaveLength(1)
        expect(updateLog[0].table).toBe(user)
        expect(updateLog[0].params).toEqual(["u-main"])
        expect(updateLog[0].values).toMatchObject({
            name: "Alice Updated",
            image: "https://cdn.grounds.ph/a.png",
            bio: "Hello",
            username: "new_alice",
            profileCompleted: true,
            dietaryAllergens: ["milk", "peanuts"],
        })
        expect(updateLog[0].values.updatedAt).toBeInstanceOf(Date)
        expect(updateLog[0].values).not.toHaveProperty("displayName")
        expect(updateLog[0].values).not.toHaveProperty("avatarUrl")
        assertNoProfileTableTouched()
    })

    it("toggles privacy settings on the authentication table", async () => {
        selectHandler = (context) => {
            if (context.table === user && context.fields?.isPrivate) {
                return [{ isPrivate: true }]
            }
            return []
        }

        expect(await updatePrivacySettings(true)).toEqual({ success: true })
        expect(updateLog).toHaveLength(1)
        expect(updateLog[0].table).toBe(user)
        expect(updateLog[0].params).toEqual(["u-main"])
        expect(updateLog[0].values).toMatchObject({ isPrivate: true })
        expect(updateLog[0].values.updatedAt).toBeInstanceOf(Date)

        expect(await getPrivacySettings()).toEqual({ isPrivate: true })
        assertNoProfileTableTouched()
    })

    it("reads a public profile from the authentication table", async () => {
        selectHandler = (context) => {
            if (context.table === user && context.fields?.name === user.name) {
                return [
                    {
                        id: "u-target",
                        username: "alice",
                        name: "Alice",
                        image: "https://cdn.grounds.ph/alice.png",
                        bio: "Coffee",
                        role: "user",
                        isSupporter: true,
                        supportSince: new Date("2026-01-01T00:00:00Z"),
                        supporterExpiresAt: null,
                        totalContribution: 5,
                        profileCompleted: true,
                        passport: defaultPassport(),
                        stats: null,
                        createdAt: new Date("2025-01-01T00:00:00Z"),
                        updatedAt: new Date("2025-02-01T00:00:00Z"),
                        isPrivate: false,
                        moderatorRegions: null,
                        dietaryAllergens: null,
                    },
                ]
            }
            if (context.table === user && context.fields?.isPrivate) {
                return [{ isPrivate: false }]
            }
            return []
        }

        const profile = await getProfileByUsername("alice")

        expect(profile).not.toBeNull()
        expect(profile?.display_name).toBe("Alice")
        expect(profile?.avatar_url).toBe("https://cdn.grounds.ph/alice.png")
        expect(profile?.is_private).toBe(false)
        expect(touchedTables).toContain(user)
        assertNoProfileTableTouched()
    })

    it("writes wishlist toggles to the authentication table", async () => {
        passports["u-main"] = {
            ...defaultPassport(),
            wishlist_ids: ["cafe-a"],
            favorite_ids: ["cafe-f"],
        }
        selectHandler = (context) => {
            if (context.table === user && context.fields?.passport) {
                const [userId] = context.params as string[]
                return [{ passport: passports[userId] ?? null }]
            }
            return []
        }

        expect(await toggleWishlist("cafe-b")).toEqual({ added: true })
        expect(updateLog).toHaveLength(1)
        expect(updateLog[0].table).toBe(user)
        expect(updateLog[0].params).toEqual(["u-main"])
        expect(updateLog[0].values.passport).toEqual({
            ...defaultPassport(),
            wishlist_ids: ["cafe-a", "cafe-b"],
            favorite_ids: ["cafe-f"],
        })

        expect(await toggleWishlist("cafe-a")).toEqual({ added: false })
        expect(updateLog).toHaveLength(2)
        expect(updateLog[1].table).toBe(user)
        expect(updateLog[1].values.passport).toMatchObject({
            wishlist_ids: ["cafe-b"],
            favorite_ids: ["cafe-f"],
        })
        assertNoProfileTableTouched()
    })

    it("writes visited toggles to the authentication table", async () => {
        passports["u-main"] = defaultPassport()
        selectHandler = (context) => {
            if (context.table === user && context.fields?.passport) {
                const [userId] = context.params as string[]
                return [{ passport: passports[userId] ?? null }]
            }
            return []
        }

        expect(await toggleVisited("cafe-b")).toEqual({ visited: true })
        expect(updateLog).toHaveLength(1)
        expect(updateLog[0].table).toBe(user)
        expect(updateLog[0].params).toEqual(["u-main"])
        expect(updateLog[0].values.passport).toMatchObject({
            visited_ids: ["cafe-b"],
            visits: [
                { cafe_id: "cafe-b", visited_at: expect.any(String) },
            ],
        })
        expect(updateUserActivityStatsCalls).toEqual(["u-main"])

        expect(await toggleVisited("cafe-b")).toEqual({ visited: false })
        expect(updateLog).toHaveLength(2)
        expect(updateLog[1].table).toBe(user)
        expect(updateLog[1].values.passport).toMatchObject({
            visited_ids: [],
            visits: [],
        })
        expect(updateUserActivityStatsCalls).toEqual(["u-main"])
        assertNoProfileTableTouched()
    })

    it("writes favourite toggles to the authentication table", async () => {
        passports["u-main"] = defaultPassport()
        selectHandler = (context) => {
            if (context.table === user && context.fields?.passport) {
                const [userId] = context.params as string[]
                return [{ passport: passports[userId] ?? null }]
            }
            return []
        }

        expect(await toggleFavorite("cafe-b")).toEqual({ favorited: true })
        expect(updateLog).toHaveLength(1)
        expect(updateLog[0].table).toBe(user)
        expect(updateLog[0].params).toEqual(["u-main"])
        expect(updateLog[0].values.passport).toMatchObject({
            favorite_ids: ["cafe-b"],
        })

        expect(await toggleFavorite("cafe-b")).toEqual({ favorited: false })
        expect(updateLog).toHaveLength(2)
        expect(updateLog[1].values.passport).toMatchObject({
            favorite_ids: [],
        })
        assertNoProfileTableTouched()
    })

    it("records a visit and writes both the visitor's and companion's passport on the authentication table", async () => {
        currentUser = { id: "u-main" }
        passports["u-main"] = defaultPassport()
        passports["u-comp"] = defaultPassport()

        selectHandler = (context) => {
            if (context.table === user) {
                if (context.fields?.passport) {
                    const [userId] = context.params as string[]
                    return [{ passport: passports[userId] ?? null }]
                }
                if (context.fields?.id) {
                    return [{ id: "u-comp" }]
                }
            }
            if (context.table === cafeVisits) {
                const keys = Object.keys(context.fields ?? {})
                if (keys.includes("companions")) {
                    return []
                }
                if (keys.length === 1 && keys[0] === "id") {
                    return []
                }
                if (keys.length === 1 && keys[0] === "count") {
                    return [{ count: 0 }]
                }
            }
            return []
        }

        const result = await recordVisit("cafe-9", ["u-comp"])

        expect(result.success).toBe(true)
        expect(result.isFirstVisit).toBe(true)
        expect(result.companions).toEqual(["u-comp"])
        expect(result.companionResults).toEqual([
            { id: "u-comp", added: true, alreadyVisited: false },
        ])

        const passportWrites = updateLog.filter(
            (entry) => entry.table === user && entry.values.passport
        )
        expect(passportWrites).toHaveLength(2)
        expect(passportWrites.map((entry) => entry.params)).toEqual([
            ["u-main"],
            ["u-comp"],
        ])
        for (const write of passportWrites) {
            expect(write.values.passport).toMatchObject({
                visited_ids: ["cafe-9"],
                visits: [
                    { cafe_id: "cafe-9", visited_at: expect.any(String) },
                ],
            })
        }
        expect(insertLog.every((entry) => entry.table === cafeVisits)).toBe(true)
        expect(insertLog.map((entry) => entry.values.userId)).toEqual([
            "u-main",
            "u-comp",
        ])
        expect(updateUserActivityStatsCalls).toEqual(["u-main"])
        assertNoProfileTableTouched()
    })

    it("expires snapshots for companions removed from a check-in", async () => {
        currentUser = { id: "u-main" }

        selectHandler = (context) => {
            if (context.table === cafeVisits) {
                const [userId] = context.params as string[]
                const keys = Object.keys(context.fields ?? {})
                if (keys.includes("companions")) {
                    if (userId === "u-main") {
                        return [{ id: "visit-main", companions: ["u-removed"] }]
                    }
                    return []
                }
                if (keys.length === 1 && keys[0] === "count") {
                    return [{ count: 1 }]
                }
            }
            return []
        }

        const result = await updateCheckIn("cafe-9", [])

        expect(result.success).toBe(true)
        expect(result.companions).toEqual([])
        expect(refreshedWidgetUsers).toEqual([["u-main", "u-removed"]])
    })

    it("writes companion passports when a check-in adds a companion", async () => {
        currentUser = { id: "u-main" }
        passports["u-comp"] = defaultPassport()

        selectHandler = (context) => {
            if (context.table === cafeVisits) {
                const [userId] = context.params as string[]
                const keys = Object.keys(context.fields ?? {})
                if (keys.includes("companions")) {
                    if (userId === "u-main") {
                        return [{ id: "visit-main", companions: [] }]
                    }
                    return []
                }
                if (keys.length === 1 && keys[0] === "count") {
                    if (userId === "u-main") {
                        return [{ count: 1 }]
                    }
                    return [{ count: 0 }]
                }
            }
            if (context.table === user) {
                if (context.fields?.passport) {
                    const [userId] = context.params as string[]
                    return [{ passport: passports[userId] ?? null }]
                }
                if (context.fields?.id) {
                    return [{ id: "u-comp" }]
                }
            }
            return []
        }

        const result = await updateCheckIn("cafe-9", ["u-comp"])

        expect(result.success).toBe(true)
        expect(result.companions).toEqual(["u-comp"])
        expect(result.companionResults).toEqual([
            { id: "u-comp", added: true, alreadyVisited: false },
        ])

        const passportWrites = updateLog.filter(
            (entry) => entry.table === user && entry.values.passport
        )
        expect(passportWrites).toHaveLength(1)
        expect(passportWrites[0].params).toEqual(["u-comp"])
        expect(passportWrites[0].values.passport).toMatchObject({
            visited_ids: ["cafe-9"],
            visits: [
                { cafe_id: "cafe-9", visited_at: expect.any(String) },
            ],
        })
        expect(insertLog.every((entry) => entry.table === cafeVisits)).toBe(true)
        assertNoProfileTableTouched()
    })
})
