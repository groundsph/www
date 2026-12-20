import { db, eq } from "@/db"
import { user } from "@/db/schema/auth"
import { normalizeRegions, normalizeRole, type ViewerProfile } from "./types"

export async function loadProfileFromDatabase(userId: string): Promise<ViewerProfile | null> {
    const [row] = await db
        .select({
            id: user.id,
            username: user.username,
            role: user.role,
            isPrivate: user.isPrivate,
            profileCompleted: user.profileCompleted,
            moderatorRegions: user.moderatorRegions,
            deletedAt: user.deletedAt,
        })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1)

    if (!row || row.deletedAt !== null) return null

    return {
        id: row.id,
        username: row.username,
        role: normalizeRole(row.role),
        isPrivate: row.isPrivate ?? false,
        profileCompleted: row.profileCompleted ?? false,
        moderatorRegions: normalizeRegions(row.moderatorRegions),
    }
}
