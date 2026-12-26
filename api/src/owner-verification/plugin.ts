import { Elysia, t } from "elysia"
import { STORAGE_BUCKETS, type StorageProvider } from "@/utils/storage/types"
import { getStorageProvider } from "@/utils/storage/factory"
import { ApiError } from "../contract/errors"
import type { RegionResolver, Viewer } from "../identity"
import { getMediaUpload } from "../media/repository"
import {
    claimSupporterPayment,
    findUnclaimedSupporterPayment,
    getCafeForTrustFlow,
    getClaimProofRecord,
    getClaimRegion,
    getMallVerificationProofRecord,
    getMallVerificationRegion,
    getOwnerVerificationProofRecord,
    getOwnerVerificationRegion,
    getSupporterAccount,
    hasPendingClaim,
    hasPendingMallVerification,
    hasPendingVerification,
    insertCafeClaim,
    insertMallVerification,
    insertOwnerVerification,
    linkedBranchExists,
    type SupporterAccount,
} from "./repository"

/**
 * Short-lived signed address lifetime for proof documents. The bucket is
 * private; a proof is readable only through an address the server signs for a
 * staff caller, never through a public URL or a caller-supplied path.
 */
export const PROOF_URL_TTL_SECONDS = 5 * 60

export const PROOF_UPLOAD_PURPOSE = "claim_proof"

export type ProofStorage = Pick<StorageProvider, "createSignedUrl">

export interface OwnerVerificationOptions {
    storage?: ProofStorage
}

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuid(value: string | undefined): value is string {
    return typeof value === "string" && UUID_RE.test(value)
}

function validationError(field: string, reason: string): never {
    throw new ApiError("validation_failed", { details: { field, reason } })
}

function requireViewer(context: unknown): Viewer {
    const viewer = (context as { viewer?: Viewer | null }).viewer
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

function proofUploadIdSchema() {
    return t.Array(t.String({ minLength: 1, maxLength: 64 }), {
        maxItems: 10,
    })
}

const claimBodySchema = t.Object({
    proof_text: t.Optional(t.String({ maxLength: 4000 })),
    proof_upload_ids: t.Optional(proofUploadIdSchema()),
})

const verificationBodySchema = t.Object({
    verification_type: t.Union([
        t.Literal("document"),
        t.Literal("email"),
        t.Literal("social_proof"),
    ]),
    proof_upload_ids: t.Optional(proofUploadIdSchema()),
    notes: t.Optional(t.String({ maxLength: 2000 })),
})

const mallVerificationBodySchema = t.Object({
    verification_type: t.Union([
        t.Literal("owner"),
        t.Literal("contributor"),
    ]),
    proof_upload_ids: proofUploadIdSchema(),
    contract_start_date: t.Optional(t.String({ maxLength: 64 })),
    contract_end_date: t.Optional(t.String({ maxLength: 64 })),
    linked_branch_id: t.Optional(t.String({ maxLength: 64 })),
    notes: t.Optional(t.String({ maxLength: 2000 })),
})

const supporterClaimBodySchema = t.Optional(
    t.Object({
        email: t.Optional(t.String({ maxLength: 320 })),
        bmc_email: t.Optional(t.String({ maxLength: 320 })),
    }),
)

const claimResponseSchema = t.Object({
    claim_id: t.String(),
    status: t.String(),
})

const verificationResponseSchema = t.Object({
    verification_id: t.String(),
    status: t.String(),
})

const proofDocumentSchema = t.Object({
    url: t.String(),
    expires_at: t.String(),
})

const proofResponseSchema = t.Object({
    url: t.String(),
    expires_at: t.String(),
    documents: t.Array(proofDocumentSchema),
})

const supporterClaimResponseSchema = t.Object({
    success: t.Boolean(),
    already_supporter: t.Boolean(),
    is_lifetime: t.Boolean(),
    badge_awarded: t.Boolean(),
    support_since: t.Union([t.String(), t.Null()]),
    supporter_expires_at: t.Union([t.String(), t.Null()]),
})

const supporterStatusResponseSchema = t.Object({
    is_supporter: t.Boolean(),
    support_since: t.Union([t.String(), t.Null()]),
    supporter_expires_at: t.Union([t.String(), t.Null()]),
    claim_email: t.String(),
    can_claim: t.Boolean(),
})

function toIso(value: Date | null | undefined): string | null {
    return value ? value.toISOString() : null
}

function alreadySupporter(account: SupporterAccount) {
    return {
        success: true,
        already_supporter: true,
        is_lifetime: account.supporterExpiresAt === null,
        badge_awarded: false,
        support_since: toIso(account.supportSince),
        supporter_expires_at: toIso(account.supporterExpiresAt),
    }
}

function parseOptionalDate(
    value: string | undefined,
    field: string,
): Date | null {
    if (value === undefined || value.trim() === "") return null
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) {
        validationError(field, "Invalid date-time")
    }
    return parsed
}

async function resolveProofUploads(
    uploadIds: readonly string[],
    userId: string,
): Promise<string[]> {
    const unique = [
        ...new Set(uploadIds.map((id) => id.trim()).filter(Boolean)),
    ]
    const paths: string[] = []
    for (const uploadId of unique) {
        if (!UUID_RE.test(uploadId)) {
            validationError(
                "proof_upload_ids",
                "Proof documents must reference uploaded proof documents",
            )
        }
        const row = await getMediaUpload(uploadId)
        if (
            !row ||
            row.userId !== userId ||
            row.status !== "ready" ||
            row.purpose !== PROOF_UPLOAD_PURPOSE ||
            row.bucket !== STORAGE_BUCKETS.OWNERSHIP_PROOFS
        ) {
            validationError(
                "proof_upload_ids",
                "Proof documents must be completed ownership proof uploads belonging to the caller",
            )
        }
        paths.push(row.objectPath)
    }
    return paths
}

function normalizeProofPath(value: string): string | null {
    const trimmed = value.trim()
    if (!trimmed) return null
    if (!trimmed.includes("://")) {
        return trimmed.split("?")[0] || null
    }
    try {
        const url = new URL(trimmed)
        const marker = `/${STORAGE_BUCKETS.OWNERSHIP_PROOFS}/`
        const index = url.pathname.indexOf(marker)
        if (index < 0) return null
        return decodeURIComponent(url.pathname.slice(index + marker.length)) || null
    } catch {
        return null
    }
}

function proofPathsFromRecord(record: {
    proofDocumentUrl?: string | null
    proofDocumentUrls?: string[] | null
    proofUrls?: string[] | null
}): string[] {
    const explicit = (record.proofDocumentUrls ?? record.proofUrls ?? []).filter(
        (value): value is string => typeof value === "string" && value.length > 0,
    )
    if (explicit.length > 0) return explicit
    return record.proofDocumentUrl ? [record.proofDocumentUrl] : []
}

function regionResolver(
    getRegion: (id: string) => Promise<string | null | undefined>,
): RegionResolver {
    return async ({ params }) => {
        const id = params.id
        if (!isUuid(id)) return undefined
        return await getRegion(id)
    }
}

export function ownerVerificationPlugin(
    options: OwnerVerificationOptions = {},
) {
    let cachedStorage = options.storage

    async function proofStorage(): Promise<ProofStorage> {
        if (!cachedStorage) cachedStorage = await getStorageProvider()
        return cachedStorage
    }

    async function signProofResponse(paths: string[]) {
        if (paths.length === 0) throw new ApiError("not_found")
        const storage = await proofStorage()
        const documents: Array<{ url: string; expires_at: string }> = []
        for (const raw of paths) {
            const path = normalizeProofPath(raw)
            if (!path) continue
            const signed = await storage.createSignedUrl(
                STORAGE_BUCKETS.OWNERSHIP_PROOFS,
                path,
                PROOF_URL_TTL_SECONDS,
            )
            if (!signed.success || !signed.signedUrl) {
                throw new ApiError("internal_error")
            }
            documents.push({
                url: signed.signedUrl,
                expires_at:
                    signed.expiresAt?.toISOString() ??
                    new Date(
                        Date.now() + PROOF_URL_TTL_SECONDS * 1000,
                    ).toISOString(),
            })
        }
        if (documents.length === 0) throw new ApiError("not_found")
        return {
            url: documents[0].url,
            expires_at: documents[0].expires_at,
            documents,
        }
    }

    return new Elysia({ name: "grounds-owner-verification" })
        .post(
            "/v1/cafes/:slug/claims",
            async (context) => {
                const viewer = requireViewer(context)
                const params = (context.params ?? {}) as {
                    slug?: string
                }
                const body = context.body as {
                    proof_text?: string
                    proof_upload_ids?: string[]
                }

                const slug = params.slug
                if (!slug) throw new ApiError("not_found")
                const cafe = await getCafeForTrustFlow(slug)
                if (!cafe) throw new ApiError("not_found")

                const owners = cafe.ownerIds ?? []
                const callerOwnsCafe = owners.includes(viewer.id)
                if (cafe.isClaimed || (owners.length > 0 && !callerOwnsCafe)) {
                    throw new ApiError("forbidden")
                }
                if (callerOwnsCafe) {
                    validationError(
                        "cafe",
                        "The caller is already an owner of this cafe",
                    )
                }

                if (await hasPendingClaim(cafe.id, viewer.id)) {
                    validationError(
                        "cafe",
                        "You already have a pending claim for this cafe",
                    )
                }

                const proofText = (body.proof_text ?? "").trim()
                const uploadIds = body.proof_upload_ids ?? []
                if (proofText.length === 0 && uploadIds.length === 0) {
                    validationError(
                        "proof_text",
                        "Provide a proof description or at least one proof document",
                    )
                }

                const proofPaths = await resolveProofUploads(
                    uploadIds,
                    viewer.id,
                )
                const inserted = await insertCafeClaim({
                    cafeId: cafe.id,
                    userId: viewer.id,
                    proofText: proofText || "Document attached",
                    proofDocumentUrl: proofPaths[0] ?? null,
                    proofDocumentUrls:
                        proofPaths.length > 0 ? proofPaths : null,
                })

                context.set.status = 201
                return {
                    claim_id: inserted.id,
                    status: inserted.status ?? "pending",
                }
            },
            {
                auth: "session",
                body: claimBodySchema,
                response: { 201: claimResponseSchema },
                detail: {
                    tags: ["cafes"],
                    summary: "Submit an ownership claim for a cafe",
                },
            },
        )
        .post(
            "/v1/cafes/:slug/verifications",
            async (context) => {
                const viewer = requireViewer(context)
                const params = (context.params ?? {}) as {
                    slug?: string
                }
                const body = context.body as {
                    verification_type: string
                    proof_upload_ids?: string[]
                    notes?: string
                }

                const slug = params.slug
                if (!slug) throw new ApiError("not_found")
                const cafe = await getCafeForTrustFlow(slug)
                if (!cafe) throw new ApiError("not_found")

                if (await hasPendingVerification(cafe.id, viewer.id)) {
                    validationError(
                        "cafe",
                        "You already have a pending verification request for this cafe",
                    )
                }

                const proofPaths = await resolveProofUploads(
                    body.proof_upload_ids ?? [],
                    viewer.id,
                )
                const notes = body.notes?.trim() || null
                const inserted = await insertOwnerVerification({
                    cafeId: cafe.id,
                    userId: viewer.id,
                    verificationType: body.verification_type,
                    proofUrls: proofPaths.length > 0 ? proofPaths : null,
                    notes,
                })

                context.set.status = 201
                return {
                    verification_id: inserted.id,
                    status: inserted.status ?? "pending",
                }
            },
            {
                auth: "session",
                body: verificationBodySchema,
                response: { 201: verificationResponseSchema },
                detail: {
                    tags: ["cafes"],
                    summary: "Request ownership verification for a cafe",
                },
            },
        )
        .post(
            "/v1/cafes/:slug/mall-verifications",
            async (context) => {
                const viewer = requireViewer(context)
                const params = (context.params ?? {}) as {
                    slug?: string
                }
                const body = context.body as {
                    verification_type: string
                    proof_upload_ids: string[]
                    contract_start_date?: string
                    contract_end_date?: string
                    linked_branch_id?: string
                    notes?: string
                }

                const slug = params.slug
                if (!slug) throw new ApiError("not_found")
                const cafe = await getCafeForTrustFlow(slug)
                if (!cafe) throw new ApiError("not_found")

                if (body.proof_upload_ids.length === 0) {
                    validationError(
                        "proof_upload_ids",
                        "A mall verification requires at least one proof document",
                    )
                }
                if (await hasPendingMallVerification(cafe.id)) {
                    validationError(
                        "cafe",
                        "A pending verification already exists for this cafe",
                    )
                }

                const proofPaths = await resolveProofUploads(
                    body.proof_upload_ids,
                    viewer.id,
                )
                if (proofPaths.length === 0) {
                    validationError(
                        "proof_upload_ids",
                        "A mall verification requires at least one proof document",
                    )
                }

                const contractStartDate = parseOptionalDate(
                    body.contract_start_date,
                    "contract_start_date",
                )
                const contractEndDate = parseOptionalDate(
                    body.contract_end_date,
                    "contract_end_date",
                )
                let linkedBranchId: string | null = null
                if (
                    body.linked_branch_id !== undefined &&
                    body.linked_branch_id.trim() !== ""
                ) {
                    if (!isUuid(body.linked_branch_id)) {
                        validationError(
                            "linked_branch_id",
                            "Invalid branch identifier",
                        )
                    }
                    if (!(await linkedBranchExists(body.linked_branch_id))) {
                        validationError(
                            "linked_branch_id",
                            "The linked branch cafe was not found",
                        )
                    }
                    linkedBranchId = body.linked_branch_id
                }

                const inserted = await insertMallVerification({
                    cafeId: cafe.id,
                    submittedBy: viewer.id,
                    verificationType: body.verification_type,
                    proofDocumentUrl: proofPaths[0] ?? null,
                    proofDocumentUrls: proofPaths,
                    contractStartDate,
                    contractEndDate,
                    linkedBranchId,
                    notes: body.notes?.trim() || null,
                })

                // A mall verification is queued for staff review. It never
                // writes `cafes.is_mall_cafe` or the verification status.
                context.set.status = 201
                return {
                    verification_id: inserted.id,
                    status: inserted.status ?? "pending",
                }
            },
            {
                auth: "session",
                body: mallVerificationBodySchema,
                response: { 201: verificationResponseSchema },
                detail: {
                    tags: ["cafes"],
                    summary: "Submit a mall verification request with documents",
                },
            },
        )
        .get(
            "/v1/me/supporter/claim",
            async (context) => {
                const viewer = requireViewer(context)
                const account = await getSupporterAccount(viewer.id)
                if (!account) throw new ApiError("unauthenticated")

                const isSupporter = account.isSupporter ?? false
                let canClaim = false
                if (!isSupporter) {
                    const payment = await findUnclaimedSupporterPayment(
                        account.email,
                    )
                    canClaim = payment !== null
                }

                return {
                    is_supporter: isSupporter,
                    support_since: toIso(account.supportSince),
                    supporter_expires_at: toIso(
                        account.supporterExpiresAt,
                    ),
                    claim_email: account.email,
                    can_claim: canClaim,
                }
            },
            {
                auth: "session",
                response: { 200: supporterStatusResponseSchema },
                detail: {
                    tags: ["me"],
                    summary: "Read supporter claim status",
                },
            },
        )
        .post(
            "/v1/me/supporter/claim",
            async (context) => {
                const viewer = requireViewer(context)
                const body = (context.body ?? {}) as {
                    email?: string
                    bmc_email?: string
                }
                const account = await getSupporterAccount(viewer.id)
                if (!account) throw new ApiError("unauthenticated")

                const email = body.email?.trim() ?? ""
                const bmcEmail = body.bmc_email?.trim() ?? ""
                if (
                    email.length > 0 &&
                    bmcEmail.length > 0 &&
                    email.toLowerCase() !== bmcEmail.toLowerCase()
                ) {
                    validationError(
                        "bmc_email",
                        "Conflicting email addresses were supplied",
                    )
                }
                const providedEmail = email || bmcEmail
                if (providedEmail.length > 0) {
                    if (
                        providedEmail.toLowerCase() !==
                        account.email.trim().toLowerCase()
                    ) {
                        throw new ApiError("forbidden", {
                            message:
                                "A supporter payment can only be claimed with the signed-in account's own email address.",
                        })
                    }
                }

                if (account.isSupporter) return alreadySupporter(account)

                const payment = await findUnclaimedSupporterPayment(
                    account.email,
                )
                if (!payment) {
                    const current = await getSupporterAccount(viewer.id)
                    if (current?.isSupporter) return alreadySupporter(current)
                    throw new ApiError("not_found", {
                        message:
                            "No unclaimed supporter payment was found for the signed-in account's email address.",
                    })
                }

                const outcome = await claimSupporterPayment({
                    userId: viewer.id,
                    payment,
                    now: new Date(),
                })
                if (!outcome.linked) {
                    validationError(
                        "email",
                        "That supporter payment has already been claimed",
                    )
                }

                return {
                    success: true,
                    already_supporter: false,
                    is_lifetime: outcome.isLifetime,
                    badge_awarded: outcome.badgeAwarded,
                    support_since: toIso(outcome.supportSince),
                    supporter_expires_at: outcome.isLifetime
                        ? null
                        : toIso(outcome.supporterExpiresAt),
                }
            },
            {
                auth: "session",
                body: supporterClaimBodySchema,
                transform({ body }) {
                    if (
                        body !== null &&
                        typeof body === "object" &&
                        !Array.isArray(body) &&
                        Object.hasOwn(body, "kofi_email")
                    ) {
                        validationError(
                            "kofi_email",
                            "Ko-fi email claims are no longer supported",
                        )
                    }
                },
                response: { 200: supporterClaimResponseSchema },
                detail: {
                    tags: ["me"],
                    summary:
                        "Claim supporter status with the account's own payment email",
                },
            },
        )
        .get(
            "/v1/manage/claims/:id/proof",
            async (context) => {
                const params = (context.params ?? {}) as { id?: string }
                if (!isUuid(params.id)) throw new ApiError("not_found")
                const record = await getClaimProofRecord(params.id)
                if (!record) throw new ApiError("not_found")
                return await signProofResponse(
                    proofPathsFromRecord(record),
                )
            },
            {
                auth: {
                    staff: true,
                    region: regionResolver(getClaimRegion),
                },
                response: { 200: proofResponseSchema },
                detail: {
                    tags: ["manage"],
                    summary:
                        "Issue a short-lived signed address for a claim proof document",
                },
            },
        )
        .get(
            "/v1/manage/verifications/:id/proof",
            async (context) => {
                const params = (context.params ?? {}) as { id?: string }
                if (!isUuid(params.id)) throw new ApiError("not_found")
                const record = await getOwnerVerificationProofRecord(
                    params.id,
                )
                if (!record) throw new ApiError("not_found")
                return await signProofResponse(
                    proofPathsFromRecord(record),
                )
            },
            {
                auth: {
                    staff: true,
                    region: regionResolver(getOwnerVerificationRegion),
                },
                response: { 200: proofResponseSchema },
                detail: {
                    tags: ["manage"],
                    summary:
                        "Issue a short-lived signed address for a verification proof document",
                },
            },
        )
        .get(
            "/v1/manage/mall-verifications/:id/proof",
            async (context) => {
                const params = (context.params ?? {}) as { id?: string }
                if (!isUuid(params.id)) throw new ApiError("not_found")
                const record = await getMallVerificationProofRecord(
                    params.id,
                )
                if (!record) throw new ApiError("not_found")
                return await signProofResponse(
                    proofPathsFromRecord(record),
                )
            },
            {
                auth: {
                    staff: true,
                    region: regionResolver(getMallVerificationRegion),
                },
                response: { 200: proofResponseSchema },
                detail: {
                    tags: ["manage"],
                    summary:
                        "Issue a short-lived signed address for a mall verification proof document",
                },
            },
        )
}
