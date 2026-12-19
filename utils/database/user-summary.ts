import { db } from "@/db"
import { user } from "@/db/schema/auth"
import { inArray } from "drizzle-orm"

/**
 * Profile-facing author/creator summary read from Better Auth's `user` table.
 * `displayName` maps onto `user.name` and `avatarUrl` onto `user.image`.
 */
export interface UserSummary {
    id: string
    username: string
    displayName: string
    avatarUrl: string | null
}

/**
 * Column selection for the repeated author-lookup pattern
 * (`select { id, username, displayName, avatarUrl } where id in (...)`).
 */
export const userSummaryColumns = {
    id: user.id,
    username: user.username,
    displayName: user.name,
    avatarUrl: user.image,
} as const

/**
 * Look up author/creator summaries by user id. This replaces the repeated
 * `profiles` author lookup across blog and events actions; the `profiles` row
 * and the `user` row share an id, so the result shape is unchanged.
 */
export async function getUserSummaries(ids: string[]): Promise<UserSummary[]> {
    if (ids.length === 0) return []

    const rows = await db
        .select(userSummaryColumns)
        .from(user)
        .where(inArray(user.id, ids))

    return rows.map((row) => ({
        id: row.id,
        username: row.username ?? "",
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
    }))
}
