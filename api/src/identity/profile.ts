import { db, eq } from "@/db"
import { profiles } from "@/db/schema"
import { normalizeRegions, normalizeRole, type ViewerProfile } from "./types"

export async function loadProfileFromDatabase(userId: string): Promise<ViewerProfile | null> {
    const [row] = await db
        .select({
            id: profiles.id,
            username: profiles.username,
            role: profiles.role,
            isPrivate: profiles.isPrivate,
            profileCompleted: profiles.profileCompleted,
            moderatorRegions: profiles.moderatorRegions,
        })
        .from(profiles)
        .where(eq(profiles.id, userId))
        .limit(1)

    if (!row) return null

    return {
        id: row.id,
        username: row.username,
        role: normalizeRole(row.role),
        isPrivate: row.isPrivate ?? false,
        profileCompleted: row.profileCompleted ?? false,
        moderatorRegions: normalizeRegions(row.moderatorRegions),
    }
}
