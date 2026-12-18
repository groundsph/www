import { db } from "@/db"
import { user } from "@/db/schema"
import { getCurrentUser, type User } from "@/lib/auth"
import { eq } from "drizzle-orm"

export type ActorRole = "admin" | "moderator" | "writer" | "user"

export interface CurrentActor {
    user: User
    role: ActorRole
}

/**
 * Read a person's role from the authentication table.
 *
 * `user.role` is the single source of truth after the identity cutover; every
 * admin action resolves the caller's role through here rather than querying the
 * table itself.
 */
export async function readUserRole(userId: string): Promise<ActorRole> {
    const result = await db
        .select({ role: user.role })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1)

    const role = result[0]?.role
    if (role === "admin" || role === "moderator" || role === "writer") {
        return role
    }
    return "user"
}

/**
 * Resolve the signed-in caller and their role in one call.
 * Returns null when there is no session.
 */
export async function getCurrentActor(): Promise<CurrentActor | null> {
    const currentUser = await getCurrentUser()
    if (!currentUser) return null

    return {
        user: currentUser,
        role: await readUserRole(currentUser.id),
    }
}

export function isStaffRole(role: ActorRole): boolean {
    return role === "admin" || role === "moderator"
}

export function isAdminRole(role: ActorRole): boolean {
    return role === "admin"
}
