import { Pool } from "pg"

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

let pool: Pool | null = null

function getPool(): Pool {
    if (!pool) {
        const connectionString = process.env.DATABASE_URL
        if (!connectionString) {
            throw new Error("DATABASE_URL is required for media uploads")
        }
        pool = new Pool({
            connectionString,
            allowExitOnIdle: true,
            idleTimeoutMillis: 10_000,
        })
    }
    return pool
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
    input: CreateMediaUploadInput
): Promise<MediaUploadRow> {
    const result = await getPool().query(
        `INSERT INTO media_uploads (
            user_id, purpose, bucket, object_path, filename,
            declared_content_type, declared_size, actual_content_type,
            actual_size, checksum_sha256, status, public_url,
            expires_at, completed_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        RETURNING *`,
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

export async function getMediaUpload(id: string): Promise<MediaUploadRow | null> {
    const result = await getPool().query(
        "SELECT * FROM media_uploads WHERE id = $1 LIMIT 1",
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
    }
): Promise<void> {
    await getPool().query(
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

export async function deleteMediaUpload(id: string, userId: string): Promise<void> {
    await getPool().query(
        "DELETE FROM media_uploads WHERE id = $1 AND user_id = $2",
        [id, userId]
    )
}
