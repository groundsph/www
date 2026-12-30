import { describe, it, expect, beforeEach, mock } from "bun:test"
import { contributionLogs, user, userBadges } from "@/db/schema"

type Row = Record<string, unknown>

interface SelectEntry {
    rows: Row[]
    table?: unknown
}

let mockCurrentUser: { id: string } | null = { id: "caller-1" }
let selectQueue: SelectEntry[] = []
const selectLog: SelectEntry[] = []
const updateCalls: { table: unknown; values: unknown }[] = []
const insertCalls: { table: unknown; values: unknown }[] = []
const refreshedWidgetUsers: string[][] = []
let insertReturningRows: Row[] = []
const deleteCalls: { table: unknown }[] = []
const logCalls: Record<string, unknown>[] = []

const makeSelectChain = () => {
    let entry: SelectEntry | null = null
    const current = () => {
        if (!entry) {
            entry = selectQueue.shift() ?? { rows: [] }
            selectLog.push(entry)
        }
        return entry
    }

    const chain: Record<string, unknown> = {
        from: (table: unknown) => {
            current().table = table
            return chain
        },
        where: () => chain,
        leftJoin: () => chain,
        innerJoin: () => chain,
        orderBy: () => chain,
        groupBy: () => chain,
        limit: () => chain,
        offset: () => chain,
        then: (
            resolve: (value: Row[]) => unknown,
            reject: (reason: unknown) => unknown
        ) => Promise.resolve(current().rows).then(resolve, reject),
    }
    return chain
}

mock.module("next/headers", () => ({
    headers: () => Promise.resolve({ get: () => null }),
}))

mock.module("next/cache", () => ({
    revalidatePath: () => {},
    revalidateTag: () => {},
}))

mock.module("@/lib/auth", () => ({
    getCurrentUser: () => Promise.resolve(mockCurrentUser),
    auth: { api: { removeUser: async () => ({}) } },
}))

mock.module("@/utils/email", () => ({
    sendCafeApprovedEmail: () => Promise.resolve({ success: true }),
    sendCafeRejectedEmail: () => Promise.resolve({ success: true }),
    sendVerificationApprovedEmail: () => Promise.resolve({ success: true }),
}))

mock.module("@/utils/storage/actions", () => ({
    deleteCafeImagesAction: () => Promise.resolve({ success: true }),
    deleteSingleCafeImageAction: () => Promise.resolve({ success: true }),
    cleanupOrphanedImages: () => Promise.resolve({ success: true }),
    processAvatarDeletionQueue: () => Promise.resolve({ success: true }),
    deleteReviewImagesAction: () => Promise.resolve({ success: true }),
    deleteBadgeImageAction: () => Promise.resolve({ success: true }),
}))

mock.module("@/utils/storage/factory", () => ({
    getStorageProvider: async () => ({
        name: "test",
        list: async () => ({ success: true, files: [] }),
    }),
    getStorageProviderName: () => "test",
    isUsingR2: () => false,
}))

mock.module("@/utils/storage", () => ({
    getStorageProvider: async () => ({
        name: "test",
        list: async () => ({ success: true, files: [] }),
    }),
    STORAGE_BUCKETS: {
        CAFES: "cafes",
        REVIEWS: "reviews",
        AVATARS: "avatars",
        BLOGS: "blogs",
        BADGES: "badges",
        MENU_PHOTOS: "menu-photos",
        EVENTS: "events",
        OWNERSHIP_PROOFS: "ownership-proofs",
        COLLECTIONS: "collections",
    },
}))

mock.module("@/utils/badges/badge-logic", () => ({
    checkAndAwardBadges: () => Promise.resolve(),
}))

mock.module("@/utils/widgets/refresh", () => ({
    refreshWidgetSnapshotsForUsers: async (userIds: string[]) => {
        refreshedWidgetUsers.push([...userIds])
    },
    refreshWidgetSnapshotsForUser: async (userId: string) => {
        refreshedWidgetUsers.push([userId])
    },
}))

mock.module("@/utils/contribution-logging", () => ({
    logContribution: () => Promise.resolve(),
    getChangedFields: () => [],
    generateChangeSummary: () => "",
}))

mock.module("@/app/api/actions/system-logs", () => ({
    logSystemAction: async (
        action: string,
        entityType: string,
        entityId: string,
        beforeValue: unknown,
        afterValue: unknown,
        metadata: unknown
    ) => {
        logCalls.push({ action, entityType, entityId, beforeValue, afterValue, metadata })
    },
}))

mock.module("@/utils/moderation/region-access", () => ({
    normalizeRegions: (regions?: string[] | null): string[] => {
        if (!regions) return []
        return Array.from(new Set(regions.map((r) => r.trim()).filter((r) => r.length > 0)))
    },
    canAccessRegion: () => true,
    getModeratorRegionsForCurrentUser: async () => [],
}))

mock.module("@/db", () => ({
    db: {
        select: () => makeSelectChain(),
        update: (table: unknown) => ({
            set: (values: unknown) => {
                const call = { table, values }
                updateCalls.push(call)
                return {
                    where: () => Promise.resolve(),
                }
            },
        }),
        insert: (table: unknown) => ({
            values: (values: unknown) => {
                insertCalls.push({ table, values })
                const rows = [...insertReturningRows]
                const chain = {
                    onConflictDoNothing: () => chain,
                    returning: () => Promise.resolve(rows),
                    then: (
                        resolve: (value: unknown[]) => unknown,
                        reject: (reason: unknown) => unknown
                    ) => Promise.resolve(rows).then(resolve, reject),
                }
                return chain
            },
        }),
        delete: (table: unknown) => {
            deleteCalls.push({ table })
            return {
                where: () => Promise.resolve(),
            }
        },
    },
}))

const admin = await import("@/app/api/actions/admin")
const { getSystemStats } = await import("@/app/api/actions/admin-stats")
const { getChatEnabledFlag, setChatEnabled } = await import(
    "@/app/api/actions/admin/feature-flags"
)
const { getCurrentActor, isAdminRole, isStaffRole, readUserRole } = await import(
    "@/app/api/actions/admin/role-gate"
)

beforeEach(() => {
    mockCurrentUser = { id: "caller-1" }
    selectQueue = []
    selectLog.length = 0
    updateCalls.length = 0
    insertCalls.length = 0
    deleteCalls.length = 0
    logCalls.length = 0
    refreshedWidgetUsers.length = 0
    insertReturningRows = []
})

const queueRole = (role: string | null) => {
    selectQueue.push({ rows: [{ role }], table: user })
}

describe("admin surface cutover — source boundary", () => {
    const adminFiles = [
        "app/api/actions/admin.ts",
        "app/api/actions/admin-stats.ts",
        "app/api/actions/admin/feature-flags.ts",
        "app/api/actions/admin/role-gate.ts",
    ]

    it("no admin action references the profile table", async () => {
        for (const file of adminFiles) {
            const source = await Bun.file(file).text()
            expect(source).not.toMatch(/\bfrom\(\s*profiles\s*\)/)
            expect(source).not.toMatch(/\bupdate\(\s*profiles\s*\)/)
            expect(source).not.toMatch(/\b(?:left|inner)?join\(\s*profiles\s*,/)
            expect(source).not.toMatch(/\bprofiles\s*\./)
            expect(source).not.toMatch(/import\s*\{[^}]*\bprofiles\b[^}]*\}\s*from\s*["']@\/db\/schema["']/)
        }
    })

    it("the role gate reads the authentication table and not the profile table", async () => {
        const source = await Bun.file("app/api/actions/admin/role-gate.ts").text()
        expect(source).toContain('.from(user)')
        expect(source).toContain('user.role')
        expect(source).not.toMatch(/\bprofiles\b/)
    })
})

describe("admin surface cutover — role gate", () => {
    it("resolves every role from the authentication table the same way as before", async () => {
        for (const role of ["admin", "moderator", "writer", "user"] as const) {
            selectQueue = []
            selectLog.length = 0
            queueRole(role)

            expect(await readUserRole("person-1")).toBe(role)
            expect(selectLog[0]?.table).toBe(user)
        }
    })

    it("treats a missing row or a null role as a plain user", async () => {
        selectQueue = [{ rows: [], table: user }]
        expect(await readUserRole("person-1")).toBe("user")

        selectQueue = [{ rows: [{ role: null }], table: user }]
        expect(await readUserRole("person-1")).toBe("user")
    })

    it("maps roles to staff and admin access exactly as before", () => {
        expect(isStaffRole("admin")).toBe(true)
        expect(isAdminRole("admin")).toBe(true)
        expect(isStaffRole("moderator")).toBe(true)
        expect(isAdminRole("moderator")).toBe(false)
        expect(isStaffRole("writer")).toBe(false)
        expect(isAdminRole("writer")).toBe(false)
        expect(isStaffRole("user")).toBe(false)
        expect(isAdminRole("user")).toBe(false)
    })

    it("returns null without querying when there is no session", async () => {
        mockCurrentUser = null
        expect(await getCurrentActor()).toBeNull()
        expect(await admin.isAdmin()).toBe(false)
        expect(await admin.getUserRole()).toBeNull()
        expect(selectLog).toEqual([])
    })

    it("isAdmin and getUserRole resolve through the shared gate", async () => {
        for (const [role, staff] of [
            ["admin", true],
            ["moderator", true],
            ["writer", false],
            ["user", false],
        ] as const) {
            selectQueue = [{ rows: [{ role }], table: user }]
            selectLog.length = 0
            expect(await admin.isAdmin()).toBe(staff)
            expect(selectLog[0]?.table).toBe(user)

            selectQueue = [{ rows: [{ role }], table: user }]
            selectLog.length = 0
            expect(await admin.getUserRole()).toBe(role)
            expect(selectLog[0]?.table).toBe(user)
        }
    })
})

const deniedCases: Array<{
    name: string
    call: () => Promise<unknown>
    expected: unknown
}> = [
    { name: "getPendingCafes", call: () => admin.getPendingCafes(), expected: [] },
    {
        name: "approveCafe",
        call: () => admin.approveCafe("cafe-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "rejectCafe",
        call: () => admin.rejectCafe("cafe-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "deleteCafe",
        call: () => admin.deleteCafe("cafe-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    { name: "getCafeById", call: () => admin.getCafeById("cafe-1"), expected: null },
    {
        name: "updateCafe",
        call: () => admin.updateCafe("cafe-1", {}),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "bulkMarkAsChain",
        call: () => admin.bulkMarkAsChain(["cafe-1"], true),
        expected: { success: false, error: "Only admins can bulk update chain status" },
    },
    {
        name: "adminDeleteCafeImage",
        call: () => admin.adminDeleteCafeImage("cafe-1", "image-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "updateCafeImages",
        call: () => admin.updateCafeImages("cafe-1", { thumbnail: null }),
        expected: { success: false, error: "Unauthorized" },
    },
    { name: "getPublishedCafes", call: () => admin.getPublishedCafes(), expected: [] },
    {
        name: "getPaginatedCafes",
        call: () => admin.getPaginatedCafes({ isPublished: true }),
        expected: { cafes: [], total: 0, page: 1, pageSize: 25, hasMore: false },
    },
    {
        name: "getCafeFilterOptions",
        call: () => admin.getCafeFilterOptions(),
        expected: { provinces: [], cities: [], totalPublished: 0, totalPending: 0 },
    },
    {
        name: "unpublishCafe",
        call: () => admin.unpublishCafe("cafe-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    { name: "getCafeStory", call: () => admin.getCafeStory("cafe-1"), expected: null },
    {
        name: "upsertCafeStory",
        call: () => admin.upsertCafeStory("cafe-1", "story"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "deleteCafeStory",
        call: () => admin.deleteCafeStory("cafe-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "adminCleanupOrphanedImages",
        call: () => admin.adminCleanupOrphanedImages(),
        expected: { success: false, error: "Admin access required" },
    },
    {
        name: "adminProcessAvatarQueue",
        call: () => admin.adminProcessAvatarQueue(),
        expected: { success: false, error: "Admin access required" },
    },
    { name: "getReportedReviews", call: () => admin.getReportedReviews(), expected: [] },
    { name: "getFlaggedReviews", call: () => admin.getFlaggedReviews(), expected: [] },
    {
        name: "getReviewsForModeration",
        call: () => admin.getReviewsForModeration(),
        expected: [],
    },
    {
        name: "moderateReview",
        call: () => admin.moderateReview("review-1", "published"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "deleteReviewAsAdmin",
        call: () => admin.deleteReviewAsAdmin("review-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "getAllBadgeDefinitions",
        call: () => admin.getAllBadgeDefinitions(),
        expected: [],
    },
    {
        name: "createBadgeDefinition",
        call: () =>
            admin.createBadgeDefinition({
                name: "Badge",
                description: "Description",
                image_url: "https://cdn.test/badge.png",
                category: "achievement",
                rarity: "common",
            }),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "updateBadgeDefinition",
        call: () => admin.updateBadgeDefinition("badge-1", {}),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "deleteBadgeDefinition",
        call: () => admin.deleteBadgeDefinition("badge-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "awardBadgeToUser",
        call: () => admin.awardBadgeToUser("person-1", "badge-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "revokeBadgeFromUser",
        call: () => admin.revokeBadgeFromUser("person-1", "badge-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "searchUsersForBadge",
        call: () => admin.searchUsersForBadge("al"),
        expected: [],
    },
    {
        name: "searchUsersForOwner",
        call: () => admin.searchUsersForOwner("al"),
        expected: [],
    },
    {
        name: "getOwnerProfiles",
        call: () => admin.getOwnerProfiles(["person-1"]),
        expected: [],
    },
    {
        name: "getUsersWithBadge",
        call: () => admin.getUsersWithBadge("badge-1"),
        expected: { users: [], total: 0, hasMore: false },
    },
    {
        name: "awardBadgeToAllUsers",
        call: () => admin.awardBadgeToAllUsers("badge-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "getFeaturedSchedules",
        call: () => admin.getFeaturedSchedules(),
        expected: [],
    },
    {
        name: "checkFeaturedConflict",
        call: () => admin.checkFeaturedConflict("2026-01-01", "2026-01-02", null),
        expected: { hasConflict: false },
    },
    {
        name: "createFeaturedSchedule",
        call: () =>
            admin.createFeaturedSchedule({
                cafe_id: "cafe-1",
                start_date: "2026-01-01",
                end_date: "2026-01-02",
                region_context: null,
            }),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "updateFeaturedSchedule",
        call: () => admin.updateFeaturedSchedule("schedule-1", {}),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "deleteFeaturedSchedule",
        call: () => admin.deleteFeaturedSchedule("schedule-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "searchCafesForFeatured",
        call: () => admin.searchCafesForFeatured("ka"),
        expected: [],
    },
    {
        name: "getPendingVerifications",
        call: () => admin.getPendingVerifications(),
        expected: [],
    },
    {
        name: "getAllVerifications",
        call: () => admin.getAllVerifications(),
        expected: [],
    },
    {
        name: "approveVerification",
        call: () => admin.approveVerification("request-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "rejectVerification",
        call: () => admin.rejectVerification("request-1", "reason"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "sendVerificationEmail",
        call: () => admin.sendVerificationEmail("request-1"),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "searchUsersForRoleAssignment",
        call: () => admin.searchUsersForRoleAssignment("al"),
        expected: [],
    },
    {
        name: "updateUserRole",
        call: () => admin.updateUserRole("person-2", "user"),
        expected: { success: false, error: "Only admins can change user roles" },
    },
    {
        name: "updateModeratorRegions",
        call: () => admin.updateModeratorRegions("person-2", ["Region I"]),
        expected: { success: false, error: "Only admins can update moderator regions" },
    },
    {
        name: "getAdminsAndModerators",
        call: () => admin.getAdminsAndModerators(),
        expected: [],
    },
    {
        name: "getPaginatedUsers",
        call: () => admin.getPaginatedUsers({}),
        expected: { users: [], total: 0, page: 1, pageSize: 20, hasMore: false },
    },
    {
        name: "deleteUserAsAdmin",
        call: () => admin.deleteUserAsAdmin("person-2"),
        expected: { success: false, error: "Unauthorized: Admin access required" },
    },
    {
        name: "getProfilesForAdmin",
        call: () => admin.getProfilesForAdmin({}),
        expected: { profiles: [], total: 0, totalSupporters: 0, totalContribution: 0 },
    },
    {
        name: "getLeaderboardSnapshotStatus",
        call: () => admin.getLeaderboardSnapshotStatus(["2026-01"]),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "backfillAllMissingLeaderboardSnapshots",
        call: () => admin.backfillAllMissingLeaderboardSnapshots(["2026-01"]),
        expected: { success: false, message: "Unauthorized" },
    },
    {
        name: "backfillLeaderboardSnapshots",
        call: () => admin.backfillLeaderboardSnapshots("2026-01"),
        expected: { success: false, message: "Unauthorized" },
    },
    {
        name: "deleteLeaderboardSnapshots",
        call: () => admin.deleteLeaderboardSnapshots("2026-01"),
        expected: { success: false, message: "Unauthorized" },
    },
    {
        name: "setCafeTestFlag",
        call: () => admin.setCafeTestFlag("cafe-1", true),
        expected: { success: false, error: "Only admins can change test flag" },
    },
    {
        name: "getChatEnabledFlag",
        call: () => getChatEnabledFlag(),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "setChatEnabled",
        call: () => setChatEnabled(true),
        expected: { success: false, error: "Only admins can change feature flags" },
    },
    {
        name: "getSystemStats",
        call: () => getSystemStats(),
        expected: { success: false, error: "Unauthorized access" },
    },
]

describe("admin surface cutover — every gated action denies a plain user", () => {
    for (const item of deniedCases) {
        it(item.name, async () => {
            mockCurrentUser = { id: "plain-user" }
            queueRole("user")

            expect(await item.call()).toEqual(item.expected)
            expect(updateCalls).toEqual([])
            expect(insertCalls).toEqual([])
            expect(deleteCalls).toEqual([])
        })
    }
})

const adminOnlyCases: Array<{
    name: string
    call: () => Promise<unknown>
    expected: unknown
}> = [
    {
        name: "bulkMarkAsChain",
        call: () => admin.bulkMarkAsChain(["cafe-1"], true),
        expected: { success: false, error: "Only admins can bulk update chain status" },
    },
    {
        name: "adminCleanupOrphanedImages",
        call: () => admin.adminCleanupOrphanedImages(),
        expected: { success: false, error: "Admin access required" },
    },
    {
        name: "adminProcessAvatarQueue",
        call: () => admin.adminProcessAvatarQueue(),
        expected: { success: false, error: "Admin access required" },
    },
    {
        name: "getLeaderboardSnapshotStatus",
        call: () => admin.getLeaderboardSnapshotStatus(["2026-01"]),
        expected: { success: false, error: "Unauthorized" },
    },
    {
        name: "backfillAllMissingLeaderboardSnapshots",
        call: () => admin.backfillAllMissingLeaderboardSnapshots(["2026-01"]),
        expected: { success: false, message: "Unauthorized" },
    },
    {
        name: "searchUsersForRoleAssignment",
        call: () => admin.searchUsersForRoleAssignment("al"),
        expected: [],
    },
    {
        name: "updateUserRole",
        call: () => admin.updateUserRole("person-2", "user"),
        expected: { success: false, error: "Only admins can change user roles" },
    },
    {
        name: "updateModeratorRegions",
        call: () => admin.updateModeratorRegions("person-2", ["Region I"]),
        expected: { success: false, error: "Only admins can update moderator regions" },
    },
    {
        name: "getAdminsAndModerators",
        call: () => admin.getAdminsAndModerators(),
        expected: [],
    },
    {
        name: "deleteUserAsAdmin",
        call: () => admin.deleteUserAsAdmin("person-2"),
        expected: { success: false, error: "Unauthorized: Admin access required" },
    },
    {
        name: "setCafeTestFlag",
        call: () => admin.setCafeTestFlag("cafe-1", true),
        expected: { success: false, error: "Only admins can change test flag" },
    },
    {
        name: "setChatEnabled",
        call: () => setChatEnabled(true),
        expected: { success: false, error: "Only admins can change feature flags" },
    },
]

describe("admin surface cutover — admin-only gates still reject moderators", () => {
    for (const item of adminOnlyCases) {
        it(item.name, async () => {
            mockCurrentUser = { id: "moderator-1" }
            queueRole("moderator")

            expect(await item.call()).toEqual(item.expected)
            expect(updateCalls).toEqual([])
            expect(insertCalls).toEqual([])
            expect(deleteCalls).toEqual([])
        })
    }
})

describe("admin surface cutover — same results from the authentication table", () => {
    it("user listing (getProfilesForAdmin) maps names and images from user", async () => {
        queueRole("admin")
        selectQueue.push({
            rows: [
                {
                    id: "person-1",
                    email: "alice@example.com",
                    username: "alice",
                    displayName: "Alice",
                    avatarUrl: "https://cdn.test/avatars/alice.webp",
                    role: "moderator",
                    isSupporter: true,
                    createdAt: new Date("2026-01-01T00:00:00.000Z"),
                    contributionCount: 3,
                },
            ],
            table: user,
        })
        selectQueue.push({ rows: [{ count: 2 }], table: user })
        selectQueue.push({ rows: [{ total: 2, totalSupporters: 1 }], table: user })
        selectQueue.push({ rows: [{ totalContribution: 7 }], table: contributionLogs })

        const result = await admin.getProfilesForAdmin({})

        expect(result).toEqual({
            profiles: [
                {
                    id: "person-1",
                    email: "alice@example.com",
                    username: "alice",
                    displayName: "Alice",
                    avatarUrl: "https://cdn.test/avatars/alice.webp",
                    role: "moderator",
                    isSupporter: true,
                    totalContribution: 3,
                    createdAt: "2026-01-01T00:00:00.000Z",
                },
            ],
            total: 2,
            totalSupporters: 1,
            totalContribution: 7,
        })
        expect(selectLog.map((entry) => entry.table)).toEqual([
            user,
            user,
            user,
            user,
            contributionLogs,
        ])
    })

    it("role change (updateUserRole) writes the authentication table and clears regions on demotion", async () => {
        queueRole("admin")
        selectQueue.push({ rows: [{ role: "moderator" }], table: user })

        const result = await admin.updateUserRole("person-2", "user")

        expect(result).toEqual({ success: true })
        expect(updateCalls).toEqual([
            { table: user, values: { role: "user", moderatorRegions: null } },
        ])
        expect(logCalls).toEqual([
            {
                action: "role_change",
                entityType: "user",
                entityId: "person-2",
                beforeValue: { role: "moderator" },
                afterValue: { role: "user" },
                metadata: { previousRole: "moderator", newRole: "user" },
            },
        ])
    })

    it("role change keeps regions when the new role is moderator", async () => {
        queueRole("admin")
        selectQueue.push({ rows: [{ role: "user" }], table: user })

        const result = await admin.updateUserRole("person-2", "moderator")

        expect(result).toEqual({ success: true })
        expect(updateCalls).toEqual([
            { table: user, values: { role: "moderator" } },
        ])
    })

    it("moderator-region assignment (updateModeratorRegions) normalizes and writes the authentication table", async () => {
        queueRole("admin")
        selectQueue.push({ rows: [{ role: "moderator" }], table: user })

        const result = await admin.updateModeratorRegions("person-2", [
            "  Region I  ",
            "Region II",
            "Region I",
        ])

        expect(result).toEqual({ success: true })
        expect(updateCalls).toEqual([
            { table: user, values: { moderatorRegions: ["Region I", "Region II"] } },
        ])
    })

    it("moderator-region assignment clears regions for an empty list", async () => {
        queueRole("admin")
        selectQueue.push({ rows: [{ role: "moderator" }], table: user })

        const result = await admin.updateModeratorRegions("person-2", [])

        expect(result).toEqual({ success: true })
        expect(updateCalls).toEqual([
            { table: user, values: { moderatorRegions: null } },
        ])
    })

    it("moderator-region assignment rejects a target who is not a moderator", async () => {
        queueRole("admin")
        selectQueue.push({ rows: [{ role: "user" }], table: user })

        const result = await admin.updateModeratorRegions("person-2", ["Region I"])

        expect(result).toEqual({
            success: false,
            error: "Target user is not a moderator",
        })
        expect(updateCalls).toEqual([])
    })

    it("badge backfill (awardBadgeToAllUsers) enumerates people from the authentication table", async () => {
        queueRole("admin")
        selectQueue.push({
            rows: [{ id: "person-1" }, { id: "person-2" }],
            table: user,
        })

        const result = await admin.awardBadgeToAllUsers("badge-1")

        expect(result).toEqual({ success: true })
        expect(selectLog.map((entry) => entry.table)).toEqual([user, user])
        expect(insertCalls.length).toBe(1)
        expect(insertCalls[0]?.table).toBe(userBadges)
        const values = insertCalls[0]?.values as Array<Record<string, unknown>>
        expect(values.map((v) => ({ userId: v.userId, badgeId: v.badgeId }))).toEqual([
            { userId: "person-1", badgeId: "badge-1" },
            { userId: "person-2", badgeId: "badge-1" },
        ])
        expect(values.every((v) => v.awardedAt instanceof Date)).toBe(true)
    })

    it("badge backfill expires snapshots only for the people who received the badge", async () => {
        queueRole("admin")
        selectQueue.push({
            rows: [{ id: "person-1" }, { id: "person-2" }],
            table: user,
        })
        insertReturningRows = [{ userId: "person-2" }]

        const result = await admin.awardBadgeToAllUsers("badge-1")

        expect(result).toEqual({ success: true })
        expect(refreshedWidgetUsers).toEqual([["person-2"]])
    })
})
