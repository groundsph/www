import { createHash } from "node:crypto"
import type { Pool } from "pg"
import { getMePool } from "./repository"

export const CONFIRMATION_IDENTIFIER_PREFIX = "me-confirmation:"
export const CONFIRMATION_TTL_SECONDS = 300

export type ConfirmationConsumeResult =
    | "consumed"
    | "not_found"
    | "expired"
    | "action_mismatch"

export class ConfirmationStore {
    constructor(private readonly pool: Pool) {}

    static identifierFor(token: string): string {
        return `${CONFIRMATION_IDENTIFIER_PREFIX}${createHash("sha256")
            .update(token)
            .digest("base64url")}`
    }

    async issue(input: {
        token: string
        userId: string
        action: string
        expiresAt: Date
    }): Promise<void> {
        await this.pool.query(
            `INSERT INTO verification
                (identifier, value, expires_at, created_at, updated_at)
             VALUES ($1, $2, $3, now(), now())`,
            [
                ConfirmationStore.identifierFor(input.token),
                JSON.stringify({ user_id: input.userId, action: input.action }),
                input.expiresAt,
            ],
        )
    }

    async consume(input: {
        token: string
        userId: string
        action: string
        now?: Date
    }): Promise<ConfirmationConsumeResult> {
        const now = input.now ?? new Date()
        const identifier = ConfirmationStore.identifierFor(input.token)
        const client = await this.pool.connect()
        try {
            await client.query("BEGIN")
            const result = await client.query(
                `SELECT id, value, expires_at
                   FROM verification
                  WHERE identifier = $1
                  FOR UPDATE`,
                [identifier],
            )
            const row = result.rows[0]
            if (!row) {
                await client.query("COMMIT")
                return "not_found"
            }
            const expiresAt = new Date(row.expires_at)
            if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
                await client.query("DELETE FROM verification WHERE id = $1", [row.id])
                await client.query("COMMIT")
                return "expired"
            }
            let payload: { user_id?: string; action?: string }
            try {
                payload = JSON.parse(String(row.value)) as {
                    user_id?: string
                    action?: string
                }
            } catch {
                await client.query("DELETE FROM verification WHERE id = $1", [row.id])
                await client.query("COMMIT")
                return "not_found"
            }
            if (payload.user_id !== input.userId) {
                await client.query("COMMIT")
                return "not_found"
            }
            if (payload.action !== input.action) {
                await client.query("COMMIT")
                return "action_mismatch"
            }
            await client.query("DELETE FROM verification WHERE id = $1", [row.id])
            await client.query("COMMIT")
            return "consumed"
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {})
            throw error
        } finally {
            client.release()
        }
    }
}



export function createConfirmationStore(): ConfirmationStore {
    return new ConfirmationStore(getMePool())
}
