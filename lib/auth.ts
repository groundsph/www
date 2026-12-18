import { headers } from "next/headers"
import { auth, type Session, type User } from "@/lib/auth-config"

export { auth }
export type { Session, User }

/**
 * Get the currently authenticated user from the Better Auth session.
 * Use this in server actions and API routes instead of db.auth.getUser()
 */
export async function getCurrentUser(): Promise<User | null> {
    const session = await auth.api.getSession({
        headers: await headers(),
    })
    return session?.user ?? null
}
