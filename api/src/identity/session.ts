import { auth } from "@/lib/auth-config"
import { readBearerToken, resolveBearerSession } from "./bearer"
import type { AuthSession } from "./types"

export async function resolveBetterAuthSession(request: Request): Promise<AuthSession | null> {
    const token = readBearerToken(request)
    if (token) return resolveBearerSession(token)
    const result = await auth.api.getSession({ headers: request.headers })
    if (!result) return null
    return {
        id: result.session.id,
        userId: result.session.userId,
        expiresAt: result.session.expiresAt,
        createdAt: result.session.createdAt,
        user: {
            id: result.user.id,
            email: result.user.email ?? null,
            name: result.user.name ?? null,
            image: result.user.image ?? null,
            role: (result.user as { role?: string | null }).role ?? null,
        },
    }
}
