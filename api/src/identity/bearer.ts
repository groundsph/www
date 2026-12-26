import { getOAuthProviderApi } from "@better-auth/oauth-provider"
import { auth, trustedNativeClient } from "@/lib/auth-config"
import { db, eq } from "@/db"
import { oauthAccessToken, session, user } from "@/db/schema/auth"
import { ApiError } from "../contract/errors"
import { isAuthApiError } from "./api-error"
import type { AuthSession } from "./types"

export function readBearerToken(request: Request): string | null {
    const match = /^Bearer[ \t]+(.+)$/i.exec(request.headers.get("authorization") ?? "")
    return match?.[1]?.trim() || null
}

async function oauthProviderApi() {
    const context = await auth.$context
    const plugin = context.getPlugin("oauth-provider")
    if (!plugin) throw new Error("The oauth-provider plugin is not registered.")
    type ProviderArguments = Parameters<typeof getOAuthProviderApi>
    return getOAuthProviderApi({ context } as ProviderArguments[0], plugin.options)
}

async function refusalFor(token: string): Promise<ApiError> {
    const api = await oauthProviderApi()
    const [row] = await db
        .select({ clientId: oauthAccessToken.clientId, revoked: oauthAccessToken.revoked })
        .from(oauthAccessToken)
        .where(eq(oauthAccessToken.token, await api.hashToken(token, "access_token")))
        .limit(1)
    if (!row || row.clientId !== trustedNativeClient.clientId) {
        return new ApiError("unauthenticated")
    }
    // An unrevoked token is only inactive through age (its own or that of its
    // sign-in session), which a refresh resolves.
    return new ApiError(row.revoked ? "session_ended" : "token_expired")
}

async function activeClaims(token: string) {
    const api = await oauthProviderApi()
    try {
        return await api.requireActiveAccessToken(token, trustedNativeClient.clientId)
    } catch (error) {
        if (isAuthApiError(error)) return null
        throw error
    }
}

/**
 * The app sign-in (OAuth grant) behind the request's access token, which holds
 * across refreshes; `null` for a website session.
 */
export async function loadBearerGrant(request: Request): Promise<string | null> {
    const token = readBearerToken(request)
    if (!token) return null
    const api = await oauthProviderApi()
    const [row] = await db
        .select({
            authorizationCodeId: oauthAccessToken.authorizationCodeId,
            refreshId: oauthAccessToken.refreshId,
        })
        .from(oauthAccessToken)
        .where(eq(oauthAccessToken.token, await api.hashToken(token, "access_token")))
        .limit(1)
    return row?.authorizationCodeId ?? row?.refreshId ?? null
}

/**
 * Resolves an access token issued to the registered app client.
 *
 * @throws {ApiError} `token_expired`, `session_ended` or `unauthenticated`
 * when the token is refused.
 */
export async function resolveBearerSession(token: string): Promise<AuthSession> {
    const claims = await activeClaims(token)
    if (!claims) throw await refusalFor(token)
    if (claims.client_id !== trustedNativeClient.clientId || !claims.sub) {
        throw new ApiError("unauthenticated")
    }

    const [owner] = await db
        .select({
            id: user.id,
            email: user.email,
            name: user.name,
            image: user.image,
            role: user.role,
            banned: user.banned,
            banExpires: user.banExpires,
            deletedAt: user.deletedAt,
        })
        .from(user)
        .where(eq(user.id, claims.sub))
        .limit(1)
    const isBanned = owner?.banned && (!owner.banExpires || owner.banExpires > new Date())
    if (!owner || owner.deletedAt || isBanned) throw new ApiError("session_ended")

    const sessionId = typeof claims.sid === "string" ? claims.sid : null
    const [signIn] = sessionId
        ? await db
              .select({ createdAt: session.createdAt })
              .from(session)
              .where(eq(session.id, sessionId))
              .limit(1)
        : []

    return {
        id: sessionId ?? `token-${owner.id}`,
        userId: owner.id,
        expiresAt: new Date(Number(claims.exp) * 1000),
        // Fresh-proof checks read this: it is the sign-in time, never the
        // token's, so refreshing cannot make a sign-in look recent.
        createdAt: signIn?.createdAt,
        user: {
            id: owner.id,
            email: owner.email,
            name: owner.name,
            image: owner.image,
            role: owner.role,
        },
    }
}
