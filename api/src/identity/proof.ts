/**
 * The one proof step for dangerous actions: a password, a passkey assertion, or
 * a sign-in (any method, providers included) from the last 5 minutes. A field
 * that is sent decides on its own, so a wrong one is never rescued by recency.
 */
import { t } from "elysia"
import { REAUTH_RECENT_SIGN_IN_MS } from "../account/constants"
import { verifyAccountPassword } from "../account/repository"
import { ApiError } from "../contract/errors"
import { verifyPasskeyProof } from "./passkeys"
import type { AuthSession } from "./types"

export const PROOF_RATE_LIMIT = { scope: "me-proof", limit: 10, windowMs: 60_000 } as const

export const passwordProofSchema = t.String({
    minLength: 1,
    maxLength: 256,
    description:
        "Proof of identity: the account password. Without `password` or `passkey`, the sign-in must be under 5 minutes old.",
})

export const passkeyProofSchema = t.Object(
    {
        response: t.Any({
            description: "The WebAuthn assertion (authentication response) as JSON.",
        }),
        challenge_token: t.String({
            pattern: "^[A-Za-z0-9._%-]+$",
            maxLength: 512,
            description: "From POST /v1/me/proof/passkey-options. Works once.",
        }),
    },
    {
        description:
            "Proof of identity: an assertion from one of the account's passkeys. Without `password` or `passkey`, the sign-in must be under 5 minutes old.",
    },
)

export interface Proof {
    password?: string
    passkey?: typeof passkeyProofSchema.static
}

export interface ProofContext {
    userId: string
    session: AuthSession
    proof: Proof
    databaseUrl?: string
    now?: Date
    freshMs?: number
}

/** `createdAt` is the sign-in time, so refreshing a token never renews it. */
function isRecentSignIn(session: AuthSession, now: Date, maxAgeMs: number): boolean {
    if (!session.createdAt) return false
    const age = now.getTime() - new Date(session.createdAt).getTime()
    return age >= 0 && age <= maxAgeMs
}

export async function hasFreshProof({
    userId,
    session,
    proof,
    databaseUrl,
    now = new Date(),
    freshMs = REAUTH_RECENT_SIGN_IN_MS,
}: ProofContext): Promise<boolean> {
    if (proof.password !== undefined) {
        return verifyAccountPassword(databaseUrl, userId, proof.password)
    }
    if (proof.passkey !== undefined) return verifyPasskeyProof(userId, proof.passkey)
    return isRecentSignIn(session, now, freshMs)
}

export function reauthenticationRequired(): ApiError {
    return new ApiError("reauthentication_required", {
        details: { methods: ["password", "passkey", "recent_sign_in"] },
    })
}

/** @throws {ApiError} `reauthentication_required` without fresh proof. */
export async function requireFreshProof(context: ProofContext): Promise<void> {
    if (!(await hasFreshProof(context))) throw reauthenticationRequired()
}
