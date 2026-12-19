import type { Client } from "pg"
import { WIDGET_SNAPSHOT_TTL_MS, type WidgetSnapshotKind } from "./limits"
import { strongEtagFor } from "./validator"

export interface WidgetSnapshotRecord {
    kind: WidgetSnapshotKind
    payload: Record<string, unknown>
    etag: string
    computedAt: Date
    validUntil: Date
}

interface SnapshotRow {
    kind: string
    payload: Record<string, unknown>
    etag: string
    computed_at: Date | string
    valid_until: Date | string
}

function asDate(value: Date | string): Date {
    return value instanceof Date ? value : new Date(value)
}

export async function loadFreshSnapshot(
    client: Client,
    input: {
        userId: string
        kind: WidgetSnapshotKind
        now: Date
    },
): Promise<WidgetSnapshotRecord | null> {
    const result = await client.query<SnapshotRow>(
        `SELECT kind, payload, etag, computed_at, valid_until
         FROM widget_snapshots
         WHERE user_id = $1
           AND kind = $2
           AND valid_until > $3
         LIMIT 1`,
        [input.userId, input.kind, input.now],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
        kind: input.kind,
        payload: row.payload,
        etag: row.etag,
        computedAt: asDate(row.computed_at),
        validUntil: asDate(row.valid_until),
    }
}

export async function saveSnapshot(
    client: Client,
    input: {
        userId: string
        kind: WidgetSnapshotKind
        payload: Record<string, unknown>
        now: Date
        validUntil?: Date
    },
): Promise<{ payload: Record<string, unknown>; etag: string }> {
    const computedAt = input.now
    const validUntil =
        input.validUntil ?? new Date(computedAt.getTime() + WIDGET_SNAPSHOT_TTL_MS)
    const initialBody = JSON.stringify(input.payload)
    const initialEtag = strongEtagFor(initialBody)
    const result = await client.query<{ payload: Record<string, unknown> }>(
        `INSERT INTO widget_snapshots
            (user_id, kind, payload, etag, computed_at, valid_until)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6)
         ON CONFLICT (user_id, kind) DO UPDATE
         SET payload = EXCLUDED.payload,
             etag = EXCLUDED.etag,
             computed_at = EXCLUDED.computed_at,
             valid_until = EXCLUDED.valid_until
         RETURNING payload`,
        [
            input.userId,
            input.kind,
            JSON.stringify(input.payload),
            initialEtag,
            computedAt,
            validUntil,
        ],
    )
    const storedPayload = result.rows[0]!.payload
    const canonicalBody = JSON.stringify(storedPayload)
    const canonicalEtag = strongEtagFor(canonicalBody)
    if (canonicalEtag !== initialEtag) {
        await client.query(
            `UPDATE widget_snapshots
             SET etag = $1
             WHERE user_id = $2 AND kind = $3`,
            [canonicalEtag, input.userId, input.kind],
        )
    }
    return { payload: storedPayload, etag: canonicalEtag }
}
