import { beforeEach, describe, expect, it, mock } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { getTableName } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"
import { user as authUser } from "@/db/schema"

delete process.env.DISCORD_WEBHOOK_URL

/**
 * Ticket 15: non-action application files read a person's record from Better
 * Auth's `user` table instead of the old `profiles` shadow table.
 */
const BATCH_FILES = [
    "app/sitemap.ts",
    "app/api/cron/daily/check-subscriptions/logic.ts",
    "app/api/profile/[userId]/route.ts",
    "app/community/[slug]/opengraph-image.tsx",
    "app/community/crawls/[slug]/opengraph-image.tsx",
    "app/profile/[username]/opengraph-image.tsx",
    "proxy.ts",
]

const PROFILE_TABLE_REFERENCE_PATTERNS = [
    /import\s*\{[^}]*\bprofiles\b[^}]*\}\s*from\s*["']@\/db\/schema["']/,
    /\bfrom\(\s*profiles\s*\)/,
    /\bupdate\(\s*profiles\s*\)/,
    /\binsert\(\s*profiles\s*\)/,
    /\b(?:left|inner)?join\(\s*profiles\s*,/,
    /\bprofiles\s*\./,
]

type QueryRecord = {
    kind: "select" | "insert" | "update" | "delete"
    table?: unknown
    from?: unknown
    joins: unknown[]
    selection?: Record<string, unknown>
    values?: unknown
    set?: unknown
    whereCondition?: unknown
}

let records: QueryRecord[] = []
let respond: (record: QueryRecord, index: number) => unknown[] = () => []

function makeSelectBuilder(record: QueryRecord) {
    const index = records.length - 1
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
        record.whereCondition = condition
    })
    chain("orderBy")
    chain("groupBy")
    chain("limit")
    chain("offset")
    builder.then = (onFulfilled: unknown, onRejected: unknown) =>
        Promise.resolve()
            .then(() => respond(record, index))
            .then(
                onFulfilled as (value: unknown) => unknown,
                onRejected as (reason: unknown) => unknown
            )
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
            return makeSelectBuilder(record)
        },
        insert: (table: unknown) => {
            const record: QueryRecord = { kind: "insert", table, joins: [] }
            records.push(record)
            const index = records.length - 1
            return {
                values: (values: unknown) => {
                    record.values = values
                    return {
                        then: (onFulfilled: unknown, onRejected: unknown) =>
                            Promise.resolve()
                                .then(() => respond(record, index))
                                .then(
                                    onFulfilled as (value: unknown) => unknown,
                                    onRejected as (reason: unknown) => unknown
                                ),
                        returning: () =>
                            Promise.resolve(respond(record, index)),
                    }
                },
            }
        },
        update: (table: unknown) => {
            const record: QueryRecord = { kind: "update", table, joins: [] }
            records.push(record)
            const index = records.length - 1
            return {
                set: (set: unknown) => {
                    record.set = set
                    return {
                        where: () => Promise.resolve(respond(record, index)),
                    }
                },
            }
        },
        delete: (table: unknown) => {
            const record: QueryRecord = { kind: "delete", table, joins: [] }
            records.push(record)
            const index = records.length - 1
            return {
                where: () => Promise.resolve(respond(record, index)),
            }
        },
    },
}))

const { default: sitemap } = await import("@/app/sitemap")
const { checkSubscriptions } = await import(
    "@/app/api/cron/daily/check-subscriptions/logic"
)

beforeEach(() => {
    records = []
    respond = () => []
})

function tableName(table: unknown): string {
    return getTableName(table as never)
}

describe("ticket 15 batch references the user table, not profiles", () => {
    it("no file in this batch references the profile table", () => {
        for (const file of BATCH_FILES) {
            const source = readFileSync(join(process.cwd(), file), "utf-8")
            for (const pattern of PROFILE_TABLE_REFERENCE_PATTERNS) {
                expect(source).not.toMatch(pattern)
            }
        }
    })
})

describe("sitemap cutover", () => {
    it("lists the same profile URLs from the authentication user table", async () => {
        const updatedAt = new Date("2026-12-01T12:00:00.000Z")
        const nullUsernameUpdatedAt = new Date("2026-11-15T12:00:00.000Z")
        respond = (record) => {
            if (record.kind === "select" && record.from === authUser) {
                return [
                    { username: "alice", updatedAt },
                    { username: "bob", updatedAt },
                    { username: null, updatedAt: nullUsernameUpdatedAt },
                ]
            }
            return []
        }

        const entries = await sitemap()
        const profileEntries = entries.filter((entry) =>
            new URL(entry.url).pathname.startsWith("/profile/")
        )

        expect(
            profileEntries.map((entry) => new URL(entry.url).pathname)
        ).toEqual(["/profile/alice", "/profile/bob"])
        expect(profileEntries[0].lastModified).toEqual(updatedAt)
        expect(profileEntries[0].changeFrequency).toBe("weekly")
        expect(profileEntries[0].priority).toBe(0.4)

        const userQuery = records.find(
            (record) => record.kind === "select" && record.from === authUser
        )
        expect(userQuery).toBeDefined()
        expect(tableName(userQuery!.from)).toBe("user")

        const queriedTables = records
            .filter((record) => record.kind === "select" && record.from)
            .map((record) => tableName(record.from))
        expect(queriedTables).toContain("user")
        expect(queriedTables).not.toContain("profiles")

        const compiled = new PgDialect().sqlToQuery(
            userQuery!.whereCondition as never
        )
        expect(compiled.sql).toContain("profile_completed")
        expect(compiled.sql).toContain("is_private")
        expect(compiled.params).toContain(true)
        expect(compiled.params).toContain(false)
    })
})

describe("scheduled subscription check cutover", () => {
    it("still clears expired supporter status on the authentication user table", async () => {
        const expiredAt = new Date("2026-01-01T00:00:00.000Z")
        respond = (record) => {
            if (record.kind === "select" && record.from === authUser) {
                return [
                    {
                        id: "user-2",
                        displayName: "Expired Supporter",
                        supporterExpiresAt: expiredAt,
                    },
                ]
            }
            if (
                record.kind === "select" &&
                record.from &&
                tableName(record.from) === "badge_definitions"
            ) {
                return [{ id: "badge-1" }]
            }
            return []
        }

        const result = await checkSubscriptions()

        expect(result.success).toBe(true)
        expect(result.supporters).toEqual({ expired: 1, total: 1 })

        const update = records.find((record) => record.kind === "update")
        expect(update).toBeDefined()
        expect(tableName(update!.table)).toBe("user")
        expect(update!.set).toEqual({ isSupporter: false })

        const removal = records.find((record) => record.kind === "delete")
        expect(removal).toBeDefined()
        expect(tableName(removal!.table)).toBe("user_badges")

        expect(
            records
                .filter((record) => record.kind === "select" && record.from)
                .map((record) => tableName(record.from))
        ).not.toContain("profiles")

        const badgeLookup = records.find(
            (record) =>
                record.kind === "select" &&
                record.from &&
                tableName(record.from) === "badge_definitions"
        )
        expect(badgeLookup).toBeDefined()
        const badgeWhere = new PgDialect().sqlToQuery(
            badgeLookup!.whereCondition as never
        )
        expect(badgeWhere.params).toContain("GroundsPH Supporter")
        expect(badgeWhere.params).not.toContain("Grounds Supporter")
    })

    it("never sweeps a lifetime supporter whose expiry is null", async () => {
        respond = () => []
        await checkSubscriptions()

        const supporterQuery = records.find(
            (record) => record.kind === "select" && record.from === authUser
        )
        expect(supporterQuery).toBeDefined()
        const compiled = new PgDialect().sqlToQuery(
            supporterQuery!.whereCondition as never
        )
        expect(compiled.sql).toContain("is not null")
        expect(compiled.sql).toContain("supporter_expires_at")
        expect(records.some((record) => record.kind === "update")).toBe(false)
        expect(records.some((record) => record.kind === "delete")).toBe(false)
    })
})
