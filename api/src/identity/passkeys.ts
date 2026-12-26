/**
 * Passkey management for callers without a website cookie. Better Auth owns the
 * WebAuthn ceremony but only serves it to a cookie session, so each call runs
 * under a session that lives for that call alone.
 */
import { createHmac, randomBytes } from "node:crypto"
import { auth } from "@/lib/auth-config"
import { failField } from "../me/validation"
import { getPgPool } from "../pg"
import { isAuthApiError } from "./api-error"

export interface PasskeyEntry {
    id: string
    name: string | null
    device_type: string
    backed_up: boolean
    created_at: string | null
}

type AssertionBody = NonNullable<
    Parameters<typeof auth.api.verifyPasskeyAuthentication>[0]
>["body"]["response"]

const CHALLENGE_COOKIE = "better-auth-passkey"

async function withCookieSession<T>(
    userId: string,
    run: (cookie: string) => Promise<T>,
): Promise<T> {
    const context = await auth.$context
    const token = randomBytes(32).toString("base64url")
    const now = new Date()
    await context.adapter.create({
        model: "session",
        data: {
            userId,
            token,
            createdAt: now,
            updatedAt: now,
            expiresAt: new Date(now.getTime() + 5 * 60_000),
        },
    })
    const signature = createHmac("sha256", context.secret).update(token).digest("base64")
    try {
        return await run(
            `${context.authCookies.sessionToken.name}=${encodeURIComponent(`${token}.${signature}`)}`,
        )
    } finally {
        await getPgPool().query("DELETE FROM session WHERE token = $1", [token])
    }
}

async function challengeCookieName(): Promise<string> {
    return (await auth.$context).createAuthCookie(CHALLENGE_COOKIE).name
}

async function startCeremony<T>(
    userId: string,
    generate: (headers: Headers) => Promise<{ headers: Headers; response: T }>,
): Promise<{ options: T; challenge_token: string }> {
    const prefix = `${await challengeCookieName()}=`
    return withCookieSession(userId, async (cookie) => {
        const { headers, response } = await generate(new Headers({ cookie }))
        const challenge = headers.getSetCookie().find((value) => value.startsWith(prefix))
        if (!challenge) throw new Error("The passkey plugin set no challenge cookie.")
        return {
            options: response,
            challenge_token: challenge.slice(prefix.length).split(";")[0]!,
        }
    })
}

export async function startPasskeyRegistration(userId: string, name?: string) {
    return startCeremony(userId, (headers) =>
        auth.api.generatePasskeyRegistrationOptions({
            headers,
            query: name ? { name } : {},
            returnHeaders: true,
        }),
    )
}

export async function addPasskey(
    userId: string,
    input: { response: unknown; challenge_token: string; name?: string },
): Promise<PasskeyEntry> {
    const challenge = `${await challengeCookieName()}=${input.challenge_token}`
    return withCookieSession(userId, async (cookie) => {
        try {
            const created = await auth.api.verifyPasskeyRegistration({
                headers: new Headers({ cookie: `${cookie}; ${challenge}` }),
                body: { response: input.response, name: input.name },
            })
            if (!created) throw new Error("The passkey plugin returned no passkey.")
            return {
                id: created.id,
                name: created.name ?? null,
                device_type: created.deviceType,
                backed_up: created.backedUp,
                created_at: created.createdAt?.toISOString() ?? null,
            }
        } catch (error) {
            if (isAuthApiError(error)) {
                failField("response", error.message || "The passkey could not be verified.")
            }
            throw error
        }
    })
}

export async function startPasskeyProof(userId: string) {
    return startCeremony(userId, (headers) =>
        auth.api.generatePasskeyAuthenticationOptions({ headers, returnHeaders: true }),
    )
}

/** Better Auth records who asked for a challenge but does not check it on use. */
async function challengeOwner(challengeToken: string): Promise<string | null> {
    const identifier = challengeToken.slice(0, challengeToken.lastIndexOf("."))
    const { internalAdapter } = await auth.$context
    const challenge = await internalAdapter.findVerificationValue(identifier)
    if (!challenge) return null
    return (JSON.parse(challenge.value) as { userData?: { id?: string } }).userData?.id ?? null
}

/**
 * Whether the assertion is a new one from this person's passkey. Better Auth
 * only verifies one by signing its owner in, so that session is ended at once.
 */
export async function verifyPasskeyProof(
    userId: string,
    input: { response: unknown; challenge_token: string },
): Promise<boolean> {
    const credentialId = (input.response as { id?: unknown } | null)?.id
    if (typeof credentialId !== "string") return false
    const owned = await getPgPool().query(
        "SELECT 1 FROM passkey WHERE credential_id = $1 AND user_id = $2",
        [credentialId, userId],
    )
    if (owned.rowCount === 0) return false
    if ((await challengeOwner(input.challenge_token)) !== userId) return false
    try {
        const { session } = await auth.api.verifyPasskeyAuthentication({
            headers: new Headers({
                cookie: `${await challengeCookieName()}=${input.challenge_token}`,
            }),
            body: { response: input.response as AssertionBody },
        })
        await getPgPool().query("DELETE FROM session WHERE token = $1", [session.token])
        return true
    } catch (error) {
        if (isAuthApiError(error)) return false
        throw error
    }
}

export async function listPasskeys(userId: string): Promise<PasskeyEntry[]> {
    const result = await getPgPool().query(
        `SELECT id, name, device_type, backed_up, created_at
           FROM passkey
          WHERE user_id = $1
          ORDER BY created_at, id`,
        [userId],
    )
    return result.rows.map((row) => ({
        ...row,
        created_at: row.created_at?.toISOString() ?? null,
    }))
}

export async function deletePasskey(userId: string, id: string): Promise<boolean> {
    const result = await getPgPool().query(
        "DELETE FROM passkey WHERE id = $1 AND user_id = $2",
        [id, userId],
    )
    return (result.rowCount ?? 0) > 0
}
