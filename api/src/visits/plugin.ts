import { Elysia, t } from "elysia"
import { evaluatePresence, type PresenceSample } from "./presence"
import {
    readRecapMonth,
    readRecapMonths,
    readVisitStats,
} from "./recap"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity"
import { failValidation } from "../query"
import {
    createPresenceSession,
    getTodayVisit,
    recordVisit,
    resolvePublicCafe,
    updateVisitCompanions,
    VISIT_TOKEN_HEADER,
    type PresenceVerdict,
    type RecordVisitOutcome,
} from "./repository"

export interface VisitsOptions {
    /** Injectable clock for deterministic Manila day-boundary tests. */
    now?: () => Date
}

function recordOf(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return value as Record<string, unknown>
}

function stringField(
    record: Record<string, unknown>,
    ...keys: string[]
): string | null {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === "string" && value.trim().length > 0) {
            return value.trim()
        }
    }
    return null
}

function requireViewer(context: unknown): Viewer {
    const viewer = (context as { viewer?: Viewer | null }).viewer
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function requireCafeIdentifier(body: Record<string, unknown>): string {
    const identifier = stringField(
        body,
        "cafe_id",
        "cafeId",
        "cafe_slug",
        "cafeSlug",
        "slug",
        "cafe",
    )
    if (!identifier) {
        failValidation(
            "cafe_id",
            "A cafe_id or cafe_slug is required for a presence submission.",
        )
    }
    return identifier
}

function optionalCafeIdentifier(
    body: Record<string, unknown>,
): string | undefined {
    return (
        stringField(
            body,
            "cafe_id",
            "cafeId",
            "cafe_slug",
            "cafeSlug",
            "slug",
            "cafe",
        ) ?? undefined
    )
}

function parseVerdict(body: Record<string, unknown>): PresenceVerdict {
    const raw =
        typeof body.verdict === "string"
            ? body.verdict
            : typeof body.decision === "string"
              ? body.decision
              : undefined
    if (raw !== undefined) {
        const normalized = raw.trim().toLowerCase()
        if (
            normalized === "present" ||
            normalized === "true" ||
            normalized === "yes"
        ) {
            return "present"
        }
        if (
            normalized === "not_present" ||
            normalized === "not-present" ||
            normalized === "absent" ||
            normalized === "false" ||
            normalized === "no"
        ) {
            return "not_present"
        }
        failValidation(
            "verdict",
            "verdict must be present or not_present.",
        )
    }
    if (typeof body.present === "boolean") {
        return body.present ? "present" : "not_present"
    }
    if (typeof body.should_prompt === "boolean") {
        return body.should_prompt ? "present" : "not_present"
    }
    if (typeof body.is_present === "boolean") {
        return body.is_present ? "present" : "not_present"
    }
    failValidation(
        "verdict",
        "verdict must be present or not_present.",
    )
}

function readAttestation(body: Record<string, unknown>): unknown {
    if (body.attestation === undefined) return undefined
    if (body.attestation === null) return null
    if (typeof body.attestation !== "object" || Array.isArray(body.attestation)) {
        failValidation(
            "attestation",
            "attestation must be an object when present.",
        )
    }
    return body.attestation
}

function requireEvidence(body: Record<string, unknown>): unknown {
    if (body.evidence === undefined || body.evidence === null) {
        failValidation("evidence", "evidence is required.")
    }
    if (typeof body.evidence !== "object") {
        failValidation(
            "evidence",
            "evidence must be an object or array of observations.",
        )
    }
    return body.evidence
}

function parseCompanionIds(body: Record<string, unknown>): string[] {
    const raw = body.companions ?? body.companion_ids ?? body.companionIds
    if (raw === undefined || raw === null) return []
    if (!Array.isArray(raw)) {
        failValidation(
            "companions",
            "companions must be an array of user ids.",
        )
    }
    return raw.filter((value): value is string => typeof value === "string")
}

function parseOptionalCompanionIds(
    body: Record<string, unknown>,
): string[] {
    const raw = body.companions ?? body.companion_ids ?? body.companionIds
    if (raw === undefined || raw === null) {
        failValidation(
            "companions",
            "companions must be an array of user ids.",
        )
    }
    if (!Array.isArray(raw)) {
        failValidation(
            "companions",
            "companions must be an array of user ids.",
        )
    }
    return raw.filter((value): value is string => typeof value === "string")
}

function readIdempotencyKey(request: Request): string | null {
    const raw = request.headers.get("idempotency-key")
    if (raw === null) return null
    const key = raw.trim()
    if (key.length === 0 || key.length > 255) {
        failValidation(
            "idempotency-key",
            "Idempotency key must be between 1 and 255 characters.",
        )
    }
    return key
}

function presenceResponse(input: {
    sessionId: string
    verdict: PresenceVerdict
    source: string
    createdAt: string
    visitToken: string | null
    expiresAt: string | null
    attestationStored: boolean
    reason: string | null
}) {
    return {
        success: true,
        session_id: input.sessionId,
        presence_session_id: input.sessionId,
        verdict: input.verdict,
        source: input.source,
        created_at: input.createdAt,
        visit_token: input.visitToken,
        token: input.visitToken,
        expires_at: input.expiresAt,
        attestation_stored: input.attestationStored,
        reason: input.reason,
    }
}

const nullableString = t.Union([t.String(), t.Null()])

const cafeAliasFields = {
    cafe_id: t.Optional(t.String({ maxLength: 128 })),
    cafeId: t.Optional(t.String({ maxLength: 128 })),
    cafe_slug: t.Optional(t.String({ maxLength: 128 })),
    cafeSlug: t.Optional(t.String({ maxLength: 128 })),
    slug: t.Optional(t.String({ maxLength: 128 })),
}

const presenceSessionBody = t.Object({
    ...cafeAliasFields,
    verdict: t.Optional(t.String({ maxLength: 32 })),
    decision: t.Optional(t.String({ maxLength: 32 })),
    present: t.Optional(t.Boolean()),
    is_present: t.Optional(t.Boolean()),
    should_prompt: t.Optional(t.Boolean()),
    evidence: t.Optional(t.Any()),
    attestation: t.Optional(t.Any()),
})

const presenceSampleSchema = t.Object({
    lat: t.Number(),
    lng: t.Number(),
    accuracy: t.Number(),
    timestamp: t.Union([t.Number(), t.String({ maxLength: 64 })]),
})

const presenceSamplesBody = t.Object({
    ...cafeAliasFields,
    samples: t.Array(presenceSampleSchema, { minItems: 1, maxItems: 1000 }),
    source: t.Optional(t.String({ maxLength: 32 })),
    visible: t.Optional(t.Boolean()),
    is_estimate: t.Optional(t.Boolean()),
    attestation: t.Optional(t.Any()),
})

const companionIdList = t.Array(t.String({ maxLength: 64 }), {
    maxItems: 20,
})

const recordVisitBody = t.Optional(
    t.Object({
        ...cafeAliasFields,
        visit_token: t.Optional(t.String({ maxLength: 512 })),
        visitToken: t.Optional(t.String({ maxLength: 512 })),
        token: t.Optional(t.String({ maxLength: 512 })),
        companions: t.Optional(companionIdList),
        companion_ids: t.Optional(companionIdList),
        companionIds: t.Optional(companionIdList),
    }),
)

const updateVisitBody = t.Object({
    companions: t.Optional(companionIdList),
    companion_ids: t.Optional(companionIdList),
    companionIds: t.Optional(companionIdList),
})

const presenceResponseSchema = t.Object({
    success: t.Boolean(),
    session_id: t.String(),
    presence_session_id: t.String(),
    verdict: t.Union([t.Literal("present"), t.Literal("not_present")]),
    source: t.String(),
    created_at: t.String(),
    visit_token: nullableString,
    token: nullableString,
    expires_at: nullableString,
    attestation_stored: t.Boolean(),
    reason: nullableString,
})

const companionResultSchema = t.Object({
    id: t.String(),
    added: t.Boolean(),
    already_visited: t.Boolean(),
})

const visitRecordSchema = t.Object({
    id: t.String(),
    user_id: t.String(),
    cafe_id: t.String(),
    cafe_slug: t.String(),
    cafe_name: t.String(),
    visited_at: nullableString,
    companions: t.Array(t.String()),
})

const recordVisitResponseSchema = t.Object({
    success: t.Boolean(),
    visit: visitRecordSchema,
    visit_id: t.String(),
    visit_count: t.Number(),
    is_first_visit: t.Boolean(),
    already_visited_today: t.Boolean(),
    milestone: t.Union([t.Number(), t.Null()]),
    companions: t.Array(t.String()),
    companion_results: t.Array(companionResultSchema),
    awarded_badges: t.Array(t.String()),
})

const updateVisitResponseSchema = t.Object({
    success: t.Boolean(),
    visit: visitRecordSchema,
    companions: t.Array(t.String()),
    companion_results: t.Array(companionResultSchema),
})

const todayCompanionSchema = t.Object({
    id: t.String(),
    username: t.String(),
    display_name: t.String(),
    avatar_url: nullableString,
    is_supporter: t.Optional(t.Boolean()),
})

const todayVisitSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    cafe_slug: t.String(),
    cafe_name: t.String(),
    visited_at: nullableString,
    companions: t.Array(todayCompanionSchema),
})

const todayResponseSchema = t.Object({
    visit: t.Union([todayVisitSchema, t.Null()]),
})

const recapCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: nullableString,
    visit_count: t.Number(),
})

const recapSummarySchema = t.Object({
    month: t.String(),
    visits: t.Number(),
    cafes: t.Number(),
    cities: t.Number(),
    new_cafes: t.Number(),
    most_visited_cafe: recapCafeSchema,
})

const recapMonthSchema = t.Object({
    ...recapSummarySchema.properties,
    passport_cafes: t.Array(recapCafeSchema),
})

const recapMonthsResponseSchema = t.Object({
    months: t.Array(recapSummarySchema),
})

const weekdayVisitsSchema = t.Object({
    mon: t.Number(),
    tue: t.Number(),
    wed: t.Number(),
    thu: t.Number(),
    fri: t.Number(),
    sat: t.Number(),
    sun: t.Number(),
})

const visitStatsResponseSchema = t.Object({
    visit_count: t.Number(),
    visits_needed: t.Number(),
    weekday_visits: t.Optional(weekdayVisitsSchema),
    top_weekday: t.Optional(
        t.Union([
            t.Literal("mon"),
            t.Literal("tue"),
            t.Literal("wed"),
            t.Literal("thu"),
            t.Literal("fri"),
            t.Literal("sat"),
            t.Literal("sun"),
        ]),
    ),
    busiest_window: t.Optional(
        t.Object({
            start_hour: t.Number(),
            end_hour: t.Number(),
            visit_count: t.Number(),
        }),
    ),
    first_visit_share: t.Optional(t.Number()),
    cities: t.Optional(t.Number()),
    longest_week_streak: t.Optional(t.Number()),
    regulars: t.Optional(t.Array(recapCafeSchema)),
})

export function visitsPlugin(options: VisitsOptions = {}) {
    const clock = options.now ?? (() => new Date())

    return new Elysia({ name: "grounds-visits" })
        .post(
            "/v1/visits/presence/sessions",
            async (context: any) => {
                const viewer = requireViewer(context)
                const body = recordOf(context.body)
                const cafeIdentifier = requireCafeIdentifier(body)
                const verdict = parseVerdict(body)
                const evidence = requireEvidence(body)
                const attestation = readAttestation(body)
                const view = await createPresenceSession({
                    userId: viewer.id,
                    cafeIdentifier,
                    verdict,
                    evidence,
                    attestation,
                    source: "client",
                    now: clock(),
                })
                context.set.status = 201
                return presenceResponse({
                    ...view,
                    reason: null,
                })
            },
            {
                body: presenceSessionBody,
                response: { 201: presenceResponseSchema },
                auth: "session",
                detail: {
                    tags: ["visits"],
                    summary:
                        "Submit a presence verdict with evidence and issue a Visit token",
                },
            },
        )
        .post(
            "/v1/visits/presence/samples",
            async (context: any) => {
                const viewer = requireViewer(context)
                const body = recordOf(context.body)
                const cafeIdentifier = requireCafeIdentifier(body)
                const rawSamples = Array.isArray(body.samples)
                    ? body.samples
                    : []
                const samples: PresenceSample[] = []
                for (const raw of rawSamples) {
                    const sample = recordOf(raw)
                    const lat = Number(sample.lat)
                    const lng = Number(sample.lng)
                    const accuracy = Number(sample.accuracy)
                    const rawTimestamp = sample.timestamp
                    const timestamp =
                        typeof rawTimestamp === "number"
                            ? rawTimestamp
                            : typeof rawTimestamp === "string"
                              ? Number(rawTimestamp)
                                || Date.parse(rawTimestamp)
                              : Number.NaN
                    if (
                        !Number.isFinite(lat) ||
                        !Number.isFinite(lng) ||
                        !Number.isFinite(accuracy) ||
                        !Number.isFinite(timestamp)
                    ) {
                        failValidation(
                            "samples",
                            "Each sample requires numeric lat, lng, accuracy and timestamp.",
                        )
                    }
                    samples.push({ lat, lng, accuracy, timestamp })
                }

                const attestation = readAttestation(body)
                const cafe = await resolvePublicCafe(cafeIdentifier)
                if (!cafe) throw new ApiError("not_found")
                const nowDate = clock()

                let verdict: PresenceVerdict = "not_present"
                let reason: string | null = "cafe_location_unavailable"
                if (cafe.lat !== null && cafe.lng !== null) {
                    const latestTimestamp = samples.reduce(
                        (latest, sample) =>
                            sample.timestamp > latest ? sample.timestamp : latest,
                        samples[0]?.timestamp ?? nowDate.getTime(),
                    )
                    const decision = evaluatePresence(
                        samples,
                        {
                            cafeId: cafe.id,
                            cafeLat: cafe.lat,
                            cafeLng: cafe.lng,
                        },
                        {
                            source:
                                typeof body.source === "string" &&
                                body.source !== "gps"
                                    ? (body.source as "ip" | "cache")
                                    : "gps",
                            isEstimate: body.is_estimate === true,
                            visible: body.visible !== false,
                            autoOpenedThisLoad: false,
                            now: latestTimestamp,
                        },
                    )
                    verdict = decision.shouldPrompt
                        ? "present"
                        : "not_present"
                    reason = decision.reason
                }

                const view = await createPresenceSession({
                    userId: viewer.id,
                    cafeIdentifier,
                    verdict,
                    evidence: { samples },
                    attestation,
                    source: "server",
                    now: nowDate,
                })
                context.set.status = 201
                return presenceResponse({
                    ...view,
                    reason,
                })
            },
            {
                body: presenceSamplesBody,
                response: { 201: presenceResponseSchema },
                auth: "session",
                detail: {
                    tags: ["visits"],
                    summary:
                        "Fallback raw-sample presence ingest for clients that cannot judge locally",
                },
            },
        )
        .post(
            "/v1/visits",
            async (context: any) => {
                const viewer = requireViewer(context)
                const body = recordOf(context.body)
                const visitToken =
                    stringField(body, "visit_token", "visitToken", "token") ??
                    context.request.headers.get(VISIT_TOKEN_HEADER)?.trim() ??
                    ""
                if (!visitToken) {
                    failValidation("visit_token", "A Visit token is required.")
                }
                const outcome: RecordVisitOutcome = await recordVisit({
                    userId: viewer.id,
                    visitToken,
                    cafeIdentifier: optionalCafeIdentifier(body),
                    companionIds: parseCompanionIds(body),
                    idempotencyKey: readIdempotencyKey(context.request),
                    now: clock(),
                })
                context.set.status = outcome.status
                return outcome.body as any
            },
            {
                body: recordVisitBody,
                response: {
                    200: recordVisitResponseSchema,
                    201: recordVisitResponseSchema,
                },
                auth: "session",
                detail: {
                    tags: ["visits"],
                    summary:
                        "Record a Visit using a single-use Visit token issued by a presence submission",
                },
            },
        )
        .patch(
            "/v1/visits/:id",
            async (context: any) => {
                const viewer = requireViewer(context)
                const body = recordOf(context.body)
                const companionIds = parseOptionalCompanionIds(body)
                return (await updateVisitCompanions({
                    visitId: String(context.params?.id ?? ""),
                    userId: viewer.id,
                    companionIds,
                    now: clock(),
                })) as any
            },
            {
                params: t.Object({ id: t.String() }),
                body: updateVisitBody,
                response: { 200: updateVisitResponseSchema },
                auth: "session",
                detail: {
                    tags: ["visits"],
                    summary:
                        "Add or remove companions on the caller's existing Visit",
                },
            },
        )
        .get(
            "/v1/visits/today/:slug",
            async (context: any) => {
                const viewer = requireViewer(context)
                return (await getTodayVisit(
                    viewer.id,
                    String(context.params?.slug ?? ""),
                    clock(),
                )) as any
            },
            {
                params: t.Object({ slug: t.String() }),
                response: { 200: todayResponseSchema },
                auth: "session",
                detail: {
                    tags: ["visits"],
                    summary:
                        "The caller's Visit at a cafe today, in Philippine time",
                },
            },
        )
        .get(
            "/v1/me/recap",
            async (context) => {
                const viewer = requireViewer(context)
                return readRecapMonths(viewer.id, clock())
            },
            {
                response: { 200: recapMonthsResponseSchema },
                auth: "session",
                detail: {
                    tags: ["me"],
                    summary:
                        "Finished Manila months with a Visit, newest first",
                },
            },
        )
        .get(
            "/v1/me/recap/:month",
            async (context) => {
                const viewer = requireViewer(context)
                return readRecapMonth(
                    viewer.id,
                    String(context.params?.month ?? ""),
                    clock(),
                )
            },
            {
                params: t.Object({ month: t.String({ maxLength: 16 }) }),
                response: { 200: recapMonthSchema },
                auth: "session",
                detail: {
                    tags: ["me"],
                    summary: "One finished Manila month of the caller's Visits",
                },
            },
        )
        .get(
            "/v1/me/visit-stats",
            async (context) => {
                const viewer = requireViewer(context)
                return readVisitStats(viewer.id, clock())
            },
            {
                response: { 200: visitStatsResponseSchema },
                auth: "session",
                detail: {
                    tags: ["me"],
                    summary: "The caller's all-time Visit stats, for Supporters",
                },
            },
        )
}
