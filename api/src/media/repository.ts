import type { PoolClient } from "pg"
import { getPgPool as getPool } from "../pg"

const MEDIA_UPLOAD_COLUMNS = `
    id, user_id, purpose, bucket, object_path, filename,
    declared_content_type, declared_size, actual_content_type,
    actual_size, checksum_sha256, status, public_url,
    expires_at, completed_at, created_at, updated_at
`

type Queryable = Pick<PoolClient, "query">

export interface MediaUploadRow {
    id: string
    userId: string
    purpose: string
    bucket: string
    objectPath: string
    filename: string
    declaredContentType: string
    declaredSize: number
    actualContentType: string | null
    actualSize: number | null
    checksumSha256: string | null
    status: string
    publicUrl: string | null
    expiresAt: Date
    completedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

function mapRow(row: Record<string, unknown>): MediaUploadRow {
    return {
        id: String(row.id),
        userId: String(row.user_id),
        purpose: String(row.purpose),
        bucket: String(row.bucket),
        objectPath: String(row.object_path),
        filename: String(row.filename),
        declaredContentType: String(row.declared_content_type),
        declaredSize: Number(row.declared_size),
        actualContentType: row.actual_content_type === null ? null : String(row.actual_content_type),
        actualSize: row.actual_size === null ? null : Number(row.actual_size),
        checksumSha256: row.checksum_sha256 === null ? null : String(row.checksum_sha256),
        status: String(row.status),
        publicUrl: row.public_url === null ? null : String(row.public_url),
        expiresAt: new Date(row.expires_at as string | Date),
        completedAt:
            row.completed_at === null ? null : new Date(row.completed_at as string | Date),
        createdAt: new Date(row.created_at as string | Date),
        updatedAt: new Date(row.updated_at as string | Date),
    }
}

export interface CreateMediaUploadInput {
    userId: string
    purpose: string
    bucket: string
    objectPath: string
    filename: string
    declaredContentType: string
    declaredSize: number
    checksumSha256?: string | null
    status: string
    publicUrl?: string | null
    expiresAt: Date
    actualContentType?: string | null
    actualSize?: number | null
    completedAt?: Date | null
}

export async function createMediaUpload(
    input: CreateMediaUploadInput,
    client?: Queryable,
): Promise<MediaUploadRow> {
    const result = await (client ?? getPool()).query(
        `INSERT INTO media_uploads (
            user_id, purpose, bucket, object_path, filename,
            declared_content_type, declared_size, actual_content_type,
            actual_size, checksum_sha256, status, public_url,
            expires_at, completed_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        RETURNING ${MEDIA_UPLOAD_COLUMNS}`,
        [
            input.userId,
            input.purpose,
            input.bucket,
            input.objectPath,
            input.filename,
            input.declaredContentType,
            input.declaredSize,
            input.actualContentType ?? null,
            input.actualSize ?? null,
            input.checksumSha256 ?? null,
            input.status,
            input.publicUrl ?? null,
            input.expiresAt,
            input.completedAt ?? null,
        ]
    )
    return mapRow(result.rows[0])
}

export async function getMediaUpload(
    id: string,
    client?: Queryable,
): Promise<MediaUploadRow | null> {
    const result = await (client ?? getPool()).query(
        `SELECT ${MEDIA_UPLOAD_COLUMNS}
           FROM media_uploads
          WHERE id = $1
          LIMIT 1`,
        [id]
    )
    return result.rows[0] ? mapRow(result.rows[0]) : null
}

export async function markMediaUploadReady(
    id: string,
    input: {
        actualContentType: string
        actualSize: number
        publicUrl: string | null
        completedAt: Date
    },
    client?: Queryable,
): Promise<void> {
    await (client ?? getPool()).query(
        `UPDATE media_uploads
         SET status = 'ready',
             actual_content_type = $2,
             actual_size = $3,
             public_url = $4,
             completed_at = $5,
             updated_at = $5
         WHERE id = $1`,
        [id, input.actualContentType, input.actualSize, input.publicUrl, input.completedAt]
    )
}

export async function deleteMediaUpload(
    id: string,
    userId: string,
    client?: Queryable,
): Promise<void> {
    await (client ?? getPool()).query(
        "DELETE FROM media_uploads WHERE id = $1 AND user_id = $2",
        [id, userId]
    )
}

export interface MediaIdempotencyInput {
    userId: string
    operation: string
    idempotencyKey: string | null
}

export interface MediaIdempotentOutcome<T> {
    status: number
    body: T
    replayed: boolean
}

export async function withMediaIdempotency<T extends Record<string, unknown>>(
    input: MediaIdempotencyInput,
    run: (client: PoolClient) => Promise<{ status: number; body: T }>,
): Promise<MediaIdempotentOutcome<T>> {
    const client = await getPool().connect()
    try {
        await client.query("BEGIN")
        if (input.idempotencyKey) {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                [
                    `media:${input.operation}:${input.userId}:${input.idempotencyKey}`,
                ],
            )
            const replay = await client.query<{
                response_status: number | string
                response_body: unknown
            }>(
                `SELECT response_status, response_body
                   FROM media_upload_idempotency_keys
                  WHERE user_id = $1
                    AND operation = $2
                    AND idempotency_key = $3
                  LIMIT 1`,
                [input.userId, input.operation, input.idempotencyKey],
            )
            const row = replay.rows[0]
            if (row) {
                await client.query("COMMIT")
                const body =
                    typeof row.response_body === "string"
                        ? (JSON.parse(row.response_body) as T)
                        : (row.response_body as T)
                return {
                    status: Number(row.response_status),
                    body,
                    replayed: true,
                }
            }
        }

        const outcome = await run(client)
        if (input.idempotencyKey) {
            await client.query(
                `INSERT INTO media_upload_idempotency_keys
                    (user_id, operation, idempotency_key, response_status, response_body)
                 VALUES ($1, $2, $3, $4, $5::jsonb)`,
                [
                    input.userId,
                    input.operation,
                    input.idempotencyKey,
                    outcome.status,
                    JSON.stringify(outcome.body),
                ],
            )
        }
        await client.query("COMMIT")
        return { ...outcome, replayed: false }
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {})
        throw error
    } finally {
        client.release()
    }
}
