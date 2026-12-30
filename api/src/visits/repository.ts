import { createHash, randomBytes } from "node:crypto"
import type { PoolClient } from "pg"
import { getPgPool as getPool } from "../pg"
import { ApiError } from "../contract/errors"
import { isActiveSupporterRow } from "../supporters"
import { publicCafeWhere } from "../explore/filters"
import { getManilaDayWindow } from "../manila"
import { refreshUserWidgetSnapshots } from "../widgets/refresh"

/** Visit tokens are short-lived: presence is a judgement about now. */
export const VISIT_TOKEN_TTL_MS = 5 * 60 * 1000
export const VISIT_TOKEN_HEADER = "x-visit-token"
export const VISIT_MILESTONES = [5, 10, 25, 50, 100] as const
export const MAX_VISIT_COMPANIONS = 5

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type PresenceVerdict = "present" | "not_present"
export type PresenceSource = "client" | "server"

export interface PresenceSessionInput {
    userId: string
    cafeIdentifier: string
    verdict: PresenceVerdict
    evidence: unknown
    attestation?: unknown
    source?: PresenceSource
    now?: Date
}

export interface PresenceSessionView {
    sessionId: string
    verdict: PresenceVerdict
    source: PresenceSource
    createdAt: string
    visitToken: string | null
    expiresAt: string | null
    attestationStored: boolean
}

export interface CompanionResult {
    id: string
    added: boolean
    already_visited: boolean
}

export interface RecordVisitInput {
    userId: string
    visitToken: string
    cafeIdentifier?: string
    companionIds?: readonly string[]
    idempotencyKey?: string | null
    now?: Date
}

export interface RecordVisitOutcome {
    status: number
    body: Record<string, unknown>
}

export interface UpdateVisitCompanionsInput {
    visitId: string
    userId: string
    companionIds: readonly string[]
    now?: Date
}

interface CafeRef {
    id: string
    slug: string
    name: string
}

interface VisitRow {
    id: string
    user_id: string
    cafe_id: string
    visited_at: Date
    companions: string[] | null
}

function iso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString()
}

export function isUuid(value: string): boolean {
    return UUID_RE.test(value)
}

export function hashVisitToken(token: string): string {
    return createHash("sha256").update(token).digest("hex")
}

function generateVisitToken(): string {
    return `vt_${randomBytes(32).toString("base64url")}`
}

async function findPublicCafe(
    client: PoolClient,
    identifier: string,
): Promise<CafeRef | null> {
    const trimmed = identifier.trim()
    if (!trimmed) return null
    const result = await client.query<{
        id: string
        slug: string
        name: string
    }>(
        `SELECT id, slug, name
           FROM cafes
          WHERE (id::text = $1 OR slug = $1)
            AND ${publicCafeWhere("cafes")}
          ORDER BY CASE WHEN id::text = $1 THEN 0 ELSE 1 END
          LIMIT 1`,
        [trimmed],
    )
    const row = result.rows[0]
    return row
        ? { id: String(row.id), slug: String(row.slug), name: String(row.name) }
        : null
}

export interface PublicCafeLocation {
    id: string
    slug: string
    name: string
    lat: number | null
    lng: number | null
}

export async function resolvePublicCafe(
    identifier: string,
): Promise<PublicCafeLocation | null> {
    const client = await getPool().connect()
    try {
        const trimmed = identifier.trim()
        if (!trimmed) return null
        const result = await client.query<{
            id: string
            slug: string
            name: string
            lat: number | string | null
            lng: number | string | null
        }>(
            `SELECT id, slug, name, lat, lng
               FROM cafes
              WHERE (id::text = $1 OR slug = $1)
                AND ${publicCafeWhere("cafes")}
              ORDER BY CASE WHEN id::text = $1 THEN 0 ELSE 1 END
              LIMIT 1`,
            [trimmed],
        )
        const row = result.rows[0]
        if (!row) return null
        const lat = row.lat === null || row.lat === undefined ? null : Number(row.lat)
        const lng = row.lng === null || row.lng === undefined ? null : Number(row.lng)
        return {
            id: String(row.id),
            slug: String(row.slug),
            name: String(row.name),
            lat: lat !== null && Number.isFinite(lat) ? lat : null,
            lng: lng !== null && Number.isFinite(lng) ? lng : null,
        }
    } finally {
        client.release()
    }
}

function normalizeCompanionIds(
    userId: string,
    raw: readonly string[] | undefined,
): string[] {
    const result: string[] = []
    const self = userId.toLowerCase()
    for (const candidate of raw ?? []) {
        if (typeof candidate !== "string") continue
        const trimmed = candidate.trim().toLowerCase()
        if (!isUuid(trimmed) || trimmed === self) continue
        if (result.includes(trimmed)) continue
        result.push(trimmed)
    }
    return result.slice(0, MAX_VISIT_COMPANIONS)
}

async function existingCompanionIds(
    client: PoolClient,
    userId: string,
    raw: readonly string[] | undefined,
): Promise<string[]> {
    const candidates = normalizeCompanionIds(userId, raw)
    if (candidates.length === 0) return []
    const result = await client.query<{ id: string }>(
        `SELECT id
           FROM "user"
          WHERE id = ANY($1::uuid[])
            AND deleted_at IS NULL`,
        [candidates],
    )
    const existing = new Set(result.rows.map((row) => String(row.id).toLowerCase()))
    return candidates.filter((id) => existing.has(id))
}

function companionList(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return value.map((item) => String(item))
}

async function countVisits(
    client: PoolClient,
    userId: string,
    cafeId: string,
): Promise<number> {
    const result = await client.query<{ count: number | string }>(
        `SELECT count(*)::int AS count
           FROM cafe_visits
          WHERE user_id = $1 AND cafe_id = $2`,
        [userId, cafeId],
    )
    return Number(result.rows[0]?.count ?? 0)
}

async function withTransaction<T>(
    action: (client: PoolClient) => Promise<T>,
): Promise<T> {
    const client = await getPool().connect()
    try {
        await client.query("BEGIN")
        const result = await action(client)
        await client.query("COMMIT")
        return result
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined)
        throw error
    } finally {
        client.release()
    }
}

export async function createPresenceSession(
    input: PresenceSessionInput,
): Promise<PresenceSessionView> {
    const now = input.now ?? new Date()
    const source = input.source ?? "client"
    const attestation =
        input.attestation === undefined || input.attestation === null
            ? null
            : JSON.stringify(input.attestation)

    return withTransaction(async (client) => {
        const cafe = await findPublicCafe(client, input.cafeIdentifier)
        if (!cafe) throw new ApiError("not_found")

        const sessionResult = await client.query<{
            id: string
            created_at: Date
        }>(
            `INSERT INTO presence_sessions
                (user_id, cafe_id, verdict, evidence, attestation, source, created_at)
             VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)
             RETURNING id, created_at`,
            [
                input.userId,
                cafe.id,
                input.verdict,
                JSON.stringify(input.evidence),
                attestation,
                source,
                now,
            ],
        )
        const session = sessionResult.rows[0]!

        let visitToken: string | null = null
        let expiresAt: Date | null = null
        if (input.verdict === "present") {
            visitToken = generateVisitToken()
            expiresAt = new Date(now.getTime() + VISIT_TOKEN_TTL_MS)
            await client.query(
                `INSERT INTO visit_tokens
                    (token_hash, user_id, cafe_id, presence_session_id,
                     expires_at, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [
                    hashVisitToken(visitToken),
                    input.userId,
                    cafe.id,
                    session.id,
                    expiresAt,
                    now,
                ],
            )
        }

        return {
            sessionId: String(session.id),
            verdict: input.verdict,
            source,
            createdAt: iso(session.created_at) ?? now.toISOString(),
            visitToken,
            expiresAt: expiresAt ? expiresAt.toISOString() : null,
            attestationStored: attestation !== null,
        }
    })
}

async function syncCompanionVisit(
    client: PoolClient,
    companionId: string,
    mainUserId: string,
    cafeId: string,
    now: Date,
): Promise<CompanionResult> {
    const window = getManilaDayWindow(now)
    const existing = await client.query<{
        id: string
        companions: string[] | null
    }>(
        `SELECT id, companions
           FROM cafe_visits
          WHERE user_id = $1
            AND cafe_id = $2
            AND visited_at >= $3
            AND visited_at < $4
          LIMIT 1`,
        [
            companionId,
            cafeId,
            window.startUtc.toISOString(),
            window.endUtc.toISOString(),
        ],
    )
    const row = existing.rows[0]
    if (row) {
        const companions = companionList(row.companions)
        if (!companions.includes(mainUserId)) {
            await client.query(
                `UPDATE cafe_visits
                    SET companions = $1::uuid[]
                  WHERE id = $2`,
                [[...companions, mainUserId], row.id],
            )
        }
        return { id: companionId, added: false, already_visited: true }
    }

    await client.query(
        `INSERT INTO cafe_visits
            (user_id, cafe_id, visited_at, companions)
         VALUES ($1, $2, $3, $4::uuid[])
         ON CONFLICT DO NOTHING`,
        [companionId, cafeId, now, [mainUserId]],
    )
    return { id: companionId, added: true, already_visited: false }
}

async function removeMainUserFromCompanionVisit(
    client: PoolClient,
    companionId: string,
    mainUserId: string,
    cafeId: string,
    now: Date,
): Promise<void> {
    const window = getManilaDayWindow(now)
    const existing = await client.query<{
        id: string
        companions: string[] | null
    }>(
        `SELECT id, companions
           FROM cafe_visits
          WHERE user_id = $1
            AND cafe_id = $2
            AND visited_at >= $3
            AND visited_at < $4
          LIMIT 1`,
        [
            companionId,
            cafeId,
            window.startUtc.toISOString(),
            window.endUtc.toISOString(),
        ],
    )
    const row = existing.rows[0]
    if (!row) return
    const companions = companionList(row.companions)
    if (!companions.includes(mainUserId)) return
    const remaining = companions.filter((id) => id !== mainUserId)
    await client.query(
        `UPDATE cafe_visits
            SET companions = $1::uuid[]
          WHERE id = $2`,
        [remaining.length > 0 ? remaining : null, row.id],
    )
}

function buildVisitRecord(input: {
    visit: VisitRow
    cafe: CafeRef
    companions: string[]
    visitCount: number
    isFirstVisit: boolean
    alreadyVisitedToday: boolean
    milestone: number | null
    companionResults: CompanionResult[]
}): Record<string, unknown> {
    return {
        success: true,
        visit: {
            id: String(input.visit.id),
            user_id: String(input.visit.user_id),
            cafe_id: input.cafe.id,
            cafe_slug: input.cafe.slug,
            cafe_name: input.cafe.name,
            visited_at: iso(input.visit.visited_at),
            companions: input.companions,
        },
        visit_id: String(input.visit.id),
        visit_count: input.visitCount,
        is_first_visit: input.isFirstVisit,
        already_visited_today: input.alreadyVisitedToday,
        milestone: input.milestone,
        companions: input.companions,
        companion_results: input.companionResults,
        awarded_badges: [],
    }
}

export async function recordVisit(
    input: RecordVisitInput,
): Promise<RecordVisitOutcome> {
    const now = input.now ?? new Date()
    const idempotencyKey = input.idempotencyKey?.trim() || null

    const outcome = await withTransaction(async (client) => {
        if (idempotencyKey) {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                [`visits:record:${input.userId}:${idempotencyKey}`],
            )
            const replay = await client.query<{
                response_status: number | string
                response_body: unknown
            }>(
                `SELECT response_status, response_body
                   FROM visit_idempotency_keys
                  WHERE user_id = $1
                    AND operation = 'record_visit'
                    AND idempotency_key = $2
                  LIMIT 1`,
                [input.userId, idempotencyKey],
            )
            const row = replay.rows[0]
            if (row) {
                const parsed =
                    typeof row.response_body === "string"
                        ? JSON.parse(row.response_body)
                        : row.response_body
                return {
                    status: Number(row.response_status),
                    body: parsed as Record<string, unknown>,
                }
            }
        }

        const tokenResult = await client.query<{
            id: string
            user_id: string
            cafe_id: string
            expires_at: Date
            used_at: Date | null
        }>(
            `SELECT id, user_id, cafe_id, expires_at, used_at
               FROM visit_tokens
              WHERE token_hash = $1
              FOR UPDATE`,
            [hashVisitToken(input.visitToken)],
        )
        const token = tokenResult.rows[0]
        if (!token) {
            throw new ApiError("forbidden", {
                message: "Visit token is not valid.",
                details: { field: "visit_token", reason: "invalid" },
            })
        }
        if (token.used_at) {
            throw new ApiError("forbidden", {
                message: "Visit token has already been used.",
                details: { field: "visit_token", reason: "used" },
            })
        }
        if (new Date(token.expires_at).getTime() <= now.getTime()) {
            throw new ApiError("forbidden", {
                message: "Visit token has expired.",
                details: { field: "visit_token", reason: "expired" },
            })
        }
        if (String(token.user_id) !== input.userId) {
            throw new ApiError("forbidden", {
                message: "Visit token belongs to a different person.",
                details: { field: "visit_token", reason: "user_mismatch" },
            })
        }

        let cafe: CafeRef | null
        if (input.cafeIdentifier && input.cafeIdentifier.trim().length > 0) {
            cafe = await findPublicCafe(client, input.cafeIdentifier)
            if (!cafe) throw new ApiError("not_found")
            if (cafe.id !== String(token.cafe_id)) {
                throw new ApiError("forbidden", {
                    message: "Visit token was issued for a different cafe.",
                    details: { field: "visit_token", reason: "cafe_mismatch" },
                })
            }
        } else {
            const tokenCafe = await findPublicCafe(client, String(token.cafe_id))
            if (!tokenCafe) throw new ApiError("not_found")
            cafe = tokenCafe
        }

        const companions = await existingCompanionIds(
            client,
            input.userId,
            input.companionIds,
        )
        const window = getManilaDayWindow(now)

        const existingToday = await client.query<VisitRow>(
            `SELECT id, user_id, cafe_id, visited_at, companions
               FROM cafe_visits
              WHERE user_id = $1
                AND cafe_id = $2
                AND visited_at >= $3
                AND visited_at < $4
              ORDER BY visited_at DESC
              LIMIT 1
              FOR UPDATE`,
            [
                input.userId,
                cafe.id,
                window.startUtc.toISOString(),
                window.endUtc.toISOString(),
            ],
        )

        let outcome: RecordVisitOutcome
        if (existingToday.rows[0]) {
            const visit = existingToday.rows[0]
            await client.query(
                `UPDATE visit_tokens
                    SET used_at = $1, used_visit_id = $2
                  WHERE id = $3 AND used_at IS NULL`,
                [now, visit.id, token.id],
            )
            const visitCount = await countVisits(client, input.userId, cafe.id)
            const body = buildVisitRecord({
                visit,
                cafe,
                companions: companionList(visit.companions),
                visitCount,
                isFirstVisit: false,
                alreadyVisitedToday: true,
                milestone: null,
                companionResults: [],
            })
            outcome = { status: 200, body }
        } else {
            const priorCount = await countVisits(client, input.userId, cafe.id)
            const isFirstVisit = priorCount === 0
            const inserted = await client.query<VisitRow>(
                `INSERT INTO cafe_visits
                    (user_id, cafe_id, visited_at, companions)
                 VALUES ($1, $2, $3, $4::uuid[])
                 ON CONFLICT DO NOTHING
                 RETURNING id, user_id, cafe_id, visited_at, companions`,
                [
                    input.userId,
                    cafe.id,
                    now,
                    companions.length > 0 ? companions : null,
                ],
            )
            let visit = inserted.rows[0]
            if (!visit) {
                const raced = await client.query<VisitRow>(
                    `SELECT id, user_id, cafe_id, visited_at, companions
                       FROM cafe_visits
                      WHERE user_id = $1
                        AND cafe_id = $2
                        AND visited_at >= $3
                        AND visited_at < $4
                      ORDER BY visited_at DESC
                      LIMIT 1`,
                    [
                        input.userId,
                        cafe.id,
                        window.startUtc.toISOString(),
                        window.endUtc.toISOString(),
                    ],
                )
                if (!raced.rows[0]) throw new ApiError("internal_error")
                visit = raced.rows[0]
            }

            await client.query(
                `UPDATE visit_tokens
                    SET used_at = $1, used_visit_id = $2
                  WHERE id = $3 AND used_at IS NULL`,
                [now, visit.id, token.id],
            )

            const companionResults: CompanionResult[] = []
            const effectiveCompanions = companionList(visit.companions)
            for (const companionId of effectiveCompanions) {
                companionResults.push(
                    await syncCompanionVisit(
                        client,
                        companionId,
                        input.userId,
                        cafe.id,
                        now,
                    ),
                )
            }

            const visitCount = await countVisits(client, input.userId, cafe.id)
            const milestone = (VISIT_MILESTONES as readonly number[]).includes(
                visitCount,
            )
                ? visitCount
                : null
            outcome = {
                status: 201,
                body: buildVisitRecord({
                    visit,
                    cafe,
                    companions: effectiveCompanions,
                    visitCount,
                    isFirstVisit,
                    alreadyVisitedToday: false,
                    milestone,
                    companionResults,
                }),
            }
        }

        if (idempotencyKey) {
            await client.query(
                `INSERT INTO visit_idempotency_keys
                    (user_id, operation, idempotency_key, response_status,
                     response_body, created_at)
                 VALUES ($1, 'record_visit', $2, $3, $4::jsonb, $5)`,
                [
                    input.userId,
                    idempotencyKey,
                    outcome.status,
                    JSON.stringify(outcome.body),
                    now,
                ],
            )
        }

        return outcome
    })

    const refreshUserIds = new Set<string>([input.userId])
    const companionResults = outcome.body.companion_results
    if (Array.isArray(companionResults)) {
        for (const result of companionResults) {
            if (
                typeof result === "object" &&
                result !== null &&
                typeof (result as { id?: unknown }).id === "string"
            ) {
                refreshUserIds.add((result as { id: string }).id)
            }
        }
    }
    for (const userId of refreshUserIds) {
        try {
            await refreshUserWidgetSnapshots({
                userId,
                kinds: ["journey", "home", "activity"],
                now,
            })
        } catch (error) {
            console.error("[api] widget snapshot refresh failed", error)
        }
    }

    return outcome
}

export async function updateVisitCompanions(
    input: UpdateVisitCompanionsInput,
): Promise<Record<string, unknown>> {
    if (!isUuid(input.visitId)) throw new ApiError("not_found")
    const now = input.now ?? new Date()
    const removedCompanionIds = new Set<string>()

    const outcome = await withTransaction(async (client) => {
        const visitResult = await client.query<{
            id: string
            user_id: string
            cafe_id: string
            visited_at: Date
            companions: string[] | null
            cafe_slug: string
            cafe_name: string
        }>(
            `SELECT v.id, v.user_id, v.cafe_id, v.visited_at, v.companions,
                    cafes.slug AS cafe_slug, cafes.name AS cafe_name
               FROM cafe_visits v
              INNER JOIN cafes ON cafes.id = v.cafe_id
              WHERE v.id = $1
              FOR UPDATE OF v`,
            [input.visitId],
        )
        const row = visitResult.rows[0]
        if (!row) throw new ApiError("not_found")
        if (String(row.user_id) !== input.userId) {
            throw new ApiError("forbidden", {
                message: "You can only update your own visit.",
            })
        }

        const oldCompanions = companionList(row.companions)
        const requested = await existingCompanionIds(
            client,
            input.userId,
            input.companionIds,
        )
        const added = requested.filter((id) => !oldCompanions.includes(id))
        const removed = oldCompanions.filter((id) => !requested.includes(id))

        const companionResults: CompanionResult[] = []
        for (const companionId of added) {
            companionResults.push(
                await syncCompanionVisit(
                    client,
                    companionId,
                    input.userId,
                    String(row.cafe_id),
                    now,
                ),
            )
        }
        for (const companionId of removed) {
            removedCompanionIds.add(companionId)
            await removeMainUserFromCompanionVisit(
                client,
                companionId,
                input.userId,
                String(row.cafe_id),
                now,
            )
        }

        const updated = await client.query<VisitRow>(
            `UPDATE cafe_visits
                SET companions = $1::uuid[]
              WHERE id = $2
              RETURNING id, user_id, cafe_id, visited_at, companions`,
            [requested.length > 0 ? requested : null, input.visitId],
        )
        const visit = updated.rows[0]!
        return {
            success: true,
            visit: {
                id: String(visit.id),
                user_id: String(visit.user_id),
                cafe_id: String(visit.cafe_id),
                cafe_slug: String(row.cafe_slug),
                cafe_name: String(row.cafe_name),
                visited_at: iso(visit.visited_at),
                companions: companionList(visit.companions),
            },
            companions: companionList(visit.companions),
            companion_results: companionResults,
        }
    })
    const refreshUserIds = new Set<string>([input.userId, ...removedCompanionIds])
    for (const result of outcome.companion_results) {
        refreshUserIds.add(result.id)
    }
    for (const userId of refreshUserIds) {
        try {
            await refreshUserWidgetSnapshots({
                userId,
                kinds: ["journey", "home", "activity"],
                now,
            })
        } catch (error) {
            console.error("[api] widget snapshot refresh failed", error)
        }
    }
    return outcome
}

export async function getTodayVisit(
    userId: string,
    cafeIdentifier: string,
    now: Date = new Date(),
): Promise<Record<string, unknown>> {
    const client = await getPool().connect()
    try {
        const cafe = await findPublicCafe(client, cafeIdentifier)
        if (!cafe) throw new ApiError("not_found")

        const window = getManilaDayWindow(now)
        const visitResult = await client.query<VisitRow>(
            `SELECT id, user_id, cafe_id, visited_at, companions
               FROM cafe_visits
              WHERE user_id = $1
                AND cafe_id = $2
                AND visited_at >= $3
                AND visited_at < $4
              ORDER BY visited_at DESC
              LIMIT 1`,
            [
                userId,
                cafe.id,
                window.startUtc.toISOString(),
                window.endUtc.toISOString(),
            ],
        )
        const visit = visitResult.rows[0]
        if (!visit) return { visit: null }

        const companionIds = companionList(visit.companions)
        const companions: Array<{
            id: string
            username: string
            display_name: string
            avatar_url: string | null
            is_supporter: boolean
        }> = []
        if (companionIds.length > 0) {
            const users = await client.query<{
                id: string
                username: string | null
                name: string
                image: string | null
                is_supporter: boolean | null
                supporter_expires_at: Date | null
            }>(
                `SELECT id, username, name, image, is_supporter, supporter_expires_at
                   FROM "user"
                  WHERE id = ANY($1::uuid[])`,
                [companionIds],
            )
            const byId = new Map(
                users.rows.map((row) => [
                    String(row.id).toLowerCase(),
                    {
                        id: String(row.id),
                        username: row.username ?? "",
                        display_name: row.name,
                        avatar_url: row.image,
                        is_supporter: isActiveSupporterRow(row, now),
                    },
                ]),
            )
            for (const companionId of companionIds) {
                const found = byId.get(companionId.toLowerCase())
                if (found) companions.push(found)
            }
        }

        return {
            visit: {
                id: String(visit.id),
                cafe_id: cafe.id,
                cafe_slug: cafe.slug,
                cafe_name: cafe.name,
                visited_at: iso(visit.visited_at),
                companions,
            },
        }
    } finally {
        client.release()
    }
}
