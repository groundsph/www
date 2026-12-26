/**
 * Signed-in devices. A device is a session, together with the app sign-ins
 * (OAuth grants) made through it. App refresh tokens carry `offline_access` and
 * outlive their session row, so a grant without one is a device of its own.
 * Ending a sign-in must go through here: deleting the session row alone leaves
 * its tokens working.
 */
import { drizzle } from "drizzle-orm/node-postgres"
import type { PoolClient } from "pg"
import { endAppTokens } from "@/lib/auth-config"
import type { MeSession } from "../me/types"
import { getPgPool } from "../pg"

export interface CurrentSignIn {
    sessionId: string
    grant: string | null
}

interface SignIn extends Omit<MeSession, "current"> {
    sessionId: string | null
    grants: string[]
    live: boolean
}

const iso = (value: Date | null) => value?.toISOString() ?? ""

async function loadSignIns(client: PoolClient, userId: string): Promise<SignIn[]> {
    const sessions = await client.query(
        `SELECT id, created_at, updated_at, expires_at, ip_address, user_agent,
                expires_at > now() AS live
           FROM session
          WHERE user_id = $1`,
        [userId],
    )
    const grants = await client.query(
        `SELECT coalesce(authorization_code_id, id::text) AS key,
                (array_agg(id ORDER BY created_at, id))[1] AS first_id,
                (array_agg(session_id) FILTER (WHERE session_id IS NOT NULL))[1] AS session_id,
                min(created_at) AS created_at,
                max(created_at) AS updated_at,
                max(expires_at) AS expires_at,
                bool_or(revoked IS NULL AND expires_at > now()) AS live
           FROM oauth_provider_refresh_token
          WHERE user_id = $1
          GROUP BY 1`,
        [userId],
    )

    const signIns = new Map<string, SignIn>(
        sessions.rows.map((row) => [
            row.id,
            {
                id: row.id,
                sessionId: row.id,
                created_at: iso(row.created_at),
                updated_at: iso(row.updated_at),
                expires_at: iso(row.expires_at),
                ip_address: row.ip_address,
                user_agent: row.user_agent,
                grants: [],
                live: row.live,
            },
        ]),
    )
    for (const grant of grants.rows) {
        const session = signIns.get(grant.session_id)
        if (session) {
            session.grants.push(grant.key)
            session.live ||= grant.live
            continue
        }
        signIns.set(grant.first_id, {
            id: grant.first_id,
            sessionId: null,
            created_at: iso(grant.created_at),
            updated_at: iso(grant.updated_at),
            expires_at: iso(grant.expires_at),
            ip_address: null,
            user_agent: null,
            grants: [grant.key],
            live: grant.live,
        })
    }
    return [...signIns.values()]
}

function isCurrent(signIn: SignIn, current: CurrentSignIn): boolean {
    return (
        signIn.sessionId === current.sessionId ||
        (current.grant !== null && signIn.grants.includes(current.grant))
    )
}

/** Deletes the chosen sessions and ends their app tokens. */
async function endChosen(
    userId: string,
    choose: (signIn: SignIn) => boolean,
): Promise<number> {
    const client = await getPgPool().connect()
    try {
        await client.query("BEGIN")
        const chosen = (await loadSignIns(client, userId)).filter(choose)
        const sessionIds = chosen.flatMap((signIn) => signIn.sessionId ?? [])
        const grants = chosen.flatMap((signIn) => signIn.grants)
        await endAppTokens(userId, { sessionIds, grants }, drizzle(client))
        await client.query("DELETE FROM session WHERE user_id = $1 AND id = ANY($2::uuid[])", [
            userId,
            sessionIds,
        ])
        await client.query("COMMIT")
        return chosen.filter((signIn) => signIn.live).length
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {})
        throw error
    } finally {
        client.release()
    }
}

/** The caller's signed-in devices, newest first. */
export async function listSignIns(
    userId: string,
    current: CurrentSignIn,
): Promise<MeSession[]> {
    const client = await getPgPool().connect()
    try {
        return (await loadSignIns(client, userId))
            .filter((signIn) => signIn.live || isCurrent(signIn, current))
            .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
            .map((signIn) => ({
                id: signIn.id,
                created_at: signIn.created_at,
                updated_at: signIn.updated_at,
                expires_at: signIn.expires_at,
                ip_address: signIn.ip_address,
                user_agent: signIn.user_agent,
                current: isCurrent(signIn, current),
            }))
    } finally {
        client.release()
    }
}

/** Signs one device out. `false` when the person has no such device. */
export async function endSignIn(userId: string, id: string): Promise<boolean> {
    let found = false
    await endChosen(userId, (signIn) => {
        const match = signIn.id === id
        found ||= match
        return match
    })
    return found
}

/**
 * Signs out every device except `keep` (all of them when omitted) and returns
 * how many were still signed in.
 */
export async function endOtherSignIns(userId: string, keep?: CurrentSignIn): Promise<number> {
    return endChosen(userId, (signIn) => !keep || !isCurrent(signIn, keep))
}
