import { randomBytes, randomUUID } from "node:crypto"
import { t } from "elysia"
import type { AnyElysia } from "elysia"
import { authConfig, removeSignInMethod, type SignInMethod } from "@/lib/auth-config"
import { verifyAccountPassword } from "../account/repository"
import { ApiError } from "../contract/errors"
import { loadBearerGrant } from "../identity/bearer"
import {
    addPasskey,
    listPasskeys,
    startPasskeyProof,
    startPasskeyRegistration,
    verifyPasskeyProof,
} from "../identity/passkeys"
import {
    PROOF_RATE_LIMIT,
    passkeyProofSchema,
    passwordProofSchema,
    requireFreshProof,
} from "../identity/proof"
import { endOtherSignIns, endSignIn, listSignIns } from "../identity/sign-ins"
import { parsePagination } from "../manage/events-blog/shared"
import { listWriterBlogPosts } from "../manage/blog/repository"
import {
    countApiKeys,
    deleteApiKey,
    insertApiKey,
    isUniqueViolation,
    loadApiKeys,
    loadAuthMethods,
    loadCredentialPassword,
    loadPrivacy,
    loadProfile,
    replacePasswordHash,
    savePasswordHash,
    updatePrivacy,
    updateProfile,
    usernameIsTaken,
} from "./repository"
import {
    CONFIRMATION_TTL_SECONDS,
    createConfirmationStore,
} from "./confirmations"
import {
    MAX_API_KEYS_PER_USER,
    generateApiKey,
    hashApiKey,
} from "./api-keys"
import type { MeProfile, MeProfilePatch } from "./types"
import {
    failField,
    validateDietaryAllergens,
    validatePasswordPolicyMessage,
    validateUsername,
} from "./validation"

const nullableString = t.Union([t.String(), t.Null()])

const meBlogPostSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    excerpt: nullableString,
    content: t.String(),
    blocks: t.Any(),
    rejection_reason: nullableString,
    rejected_by: nullableString,
    rejected_at: nullableString,
    cover_image: nullableString,
    author_id: t.String(),
    cafe_id: nullableString,
    category: t.String(),
    status: t.String(),
    tags: t.Union([t.Array(t.String()), t.Null()]),
    images: t.Union([t.Array(t.String()), t.Null()]),
    tagged_cafe_ids: t.Union([t.Array(t.String()), t.Null()]),
    crawl_id: nullableString,
    featured: t.Boolean(),
    views_count: t.Number(),
    published_at: nullableString,
    created_at: nullableString,
    updated_at: nullableString,
})

const meBlogPostsQuerySchema = t.Object({
    page: t.Optional(t.Numeric({ minimum: 1 })),
    page_size: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    status: t.Optional(t.String()),
    category: t.Optional(t.String()),
    search: t.Optional(t.String()),
})

const meBlogPostsResponseSchema = t.Object({
    data: t.Array(meBlogPostSchema),
    total: t.Number(),
    page: t.Number(),
    page_size: t.Number(),
    has_more: t.Boolean(),
})

export const USERNAME_AVAILABILITY_RATE_LIMIT = {
    scope: "me-username-available",
    limit: 20,
    windowMs: 60_000,
} as const

const profileSchema = t.Object({
    id: t.String(),
    username: nullableString,
    display_name: t.String(),
    avatar_url: nullableString,
    bio: nullableString,
    role: t.String(),
    is_supporter: t.Boolean(),
    support_since: nullableString,
    supporter_expires_at: nullableString,
    total_contribution: t.Number(),
    profile_completed: t.Boolean(),
    is_private: t.Boolean(),
    moderator_regions: t.Union([t.Array(t.String()), t.Null()]),
    dietary_allergens: t.Union([t.Array(t.String()), t.Null()]),
    created_at: t.String(),
    updated_at: t.String(),
})

const meResponseSchema = t.Object({
    profile: profileSchema,
    email: t.Optional(nullableString),
})
const updateMeResponseSchema = t.Object({
    success: t.Boolean(),
    profile: profileSchema,
})

const patchMeBodySchema = t.Object({
    display_name: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
    bio: t.Optional(t.Union([t.String({ maxLength: 500 }), t.Null()])),
    avatar_url: t.Optional(t.Union([t.String({ maxLength: 2048 }), t.Null()])),
    username: t.Optional(t.String({ minLength: 1, maxLength: 50 })),
    profile_completed: t.Optional(t.Boolean()),
    dietary_allergens: t.Optional(
        t.Union([t.Array(t.String({ maxLength: 32 }), { maxItems: 9 }), t.Null()]),
    ),
})

const usernameAvailableQuerySchema = t.Object({
    username: t.String({ minLength: 1, maxLength: 50 }),
})

const usernameAvailableResponseSchema = t.Object({
    available: t.Boolean(),
})

const privacyResponseSchema = t.Object({ is_private: t.Boolean() })

const authMethodsResponseSchema = t.Object({
    has_passkey: t.Boolean(),
    has_password: t.Boolean(),
    has_oauth: t.Boolean(),
    has_totp: t.Literal(false),
    methods: t.Array(t.String()),
    linked_accounts: t.Array(
        t.Object({ provider: t.String(), created_at: t.String() }),
    ),
    unavailable_methods: t.Array(t.String()),
    totp: t.Object({ available: t.Literal(false), reason: t.String() }),
})

const setPasswordBodySchema = t.Object({
    password: t.Optional(t.String({ maxLength: 256 })),
    new_password: t.Optional(t.String({ maxLength: 256 })),
    passkey: t.Optional(passkeyProofSchema),
})

const setPasswordResponseSchema = t.Object({
    success: t.Boolean(),
    has_password: t.Boolean(),
})

const sessionSchema = t.Object({
    id: t.String(),
    created_at: t.String(),
    updated_at: t.String(),
    expires_at: t.String(),
    ip_address: nullableString,
    user_agent: nullableString,
    current: t.Boolean(),
})

const sessionsResponseSchema = t.Object({
    sessions: t.Array(sessionSchema),
})

const revokeSessionResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    revoked: t.Boolean(),
})

const revokeOtherSessionsResponseSchema = t.Object({
    success: t.Boolean(),
    revoked: t.Number(),
})

export const PASSWORD_CHANGE_RATE_LIMIT = {
    scope: "me-password-change",
    limit: 10,
    windowMs: 60_000,
} as const

const changePasswordBodySchema = t.Object({
    current_password: t.Optional(passwordProofSchema),
    passkey: t.Optional(passkeyProofSchema),
    new_password: t.String({ minLength: 1, maxLength: 256 }),
    revoke_other_sessions: t.Optional(t.Boolean()),
})

const changePasswordResponseSchema = t.Object({ success: t.Boolean() })

const passkeySchema = t.Object({
    id: t.String(),
    name: nullableString,
    device_type: t.String(),
    backed_up: t.Boolean(),
    created_at: nullableString,
})

const passkeysResponseSchema = t.Object({ passkeys: t.Array(passkeySchema) })

const proofFields = {
    password: t.Optional(passwordProofSchema),
    passkey: t.Optional(passkeyProofSchema),
}

const passkeyOptionsBodySchema = t.Object({
    ...proofFields,
    name: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
})

const passkeyOptionsResponseSchema = t.Object({
    options: t.Any(),
    challenge_token: t.String(),
})

const addPasskeyBodySchema = t.Object({
    ...proofFields,
    response: t.Any(),
    challenge_token: t.String({ pattern: "^[A-Za-z0-9._%-]+$", maxLength: 512 }),
    name: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
})

const addPasskeyResponseSchema = t.Object({ passkey: passkeySchema })

const proofBodySchema = t.Optional(t.Object(proofFields))

const deletePasskeyResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    deleted: t.Boolean(),
})

const linkedAccountParamsSchema = t.Object({
    provider: t.Union([t.Literal("google"), t.Literal("discord"), t.Literal("apple")]),
})

const disconnectAccountResponseSchema = t.Object({
    success: t.Boolean(),
    provider: t.String(),
    disconnected: t.Boolean(),
})

const apiKeySchema = t.Object({
    id: t.String(),
    name: nullableString,
    prefix: nullableString,
    start: nullableString,
    created_at: t.String(),
    expires_at: nullableString,
    enabled: t.Boolean(),
})

const apiKeysResponseSchema = t.Object({
    api_keys: t.Array(apiKeySchema),
})

const createApiKeyBodySchema = t.Object({
    name: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    expires_at: t.Optional(t.Union([t.String({ maxLength: 64 }), t.Null()])),
    expires_in: t.Optional(t.Union([t.Integer({ minimum: 1 }), t.Null()])),
})

const createApiKeyResponseSchema = t.Object({
    key: t.String(),
    api_key: apiKeySchema,
})

const deleteApiKeyResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    deleted: t.Boolean(),
})

const idParamsSchema = t.Object({ id: t.String({ minLength: 1, maxLength: 64 }) })

const confirmationStatusResponseSchema = t.Object({
    has_passkey: t.Boolean(),
    has_password: t.Boolean(),
    has_totp: t.Literal(false),
    preferred_method: nullableString,
    available_methods: t.Array(t.String()),
    unavailable_methods: t.Array(t.String()),
    totp: t.Object({ available: t.Literal(false), reason: t.String() }),
})

const issueConfirmationBodySchema = t.Object({
    action: t.String({ minLength: 1, maxLength: 100 }),
    method: t.Optional(t.String({ maxLength: 32 })),
    password: t.Optional(t.String({ maxLength: 256 })),
    passkey: t.Optional(passkeyProofSchema),
    code: t.Optional(t.String({ maxLength: 64 })),
})

const issueConfirmationResponseSchema = t.Object({
    confirmation_id: t.String(),
    confirmation_token: t.String(),
    token: t.String(),
    action: t.String(),
    expires_at: t.String(),
})

const verifyConfirmationBodySchema = t.Object({
    action: t.String({ minLength: 1, maxLength: 100 }),
    confirmation_token: t.Optional(t.String({ maxLength: 512 })),
    token: t.Optional(t.String({ maxLength: 512 })),
    confirmation_id: t.Optional(t.String({ maxLength: 512 })),
})

const verifyConfirmationResponseSchema = t.Object({
    valid: t.Boolean(),
    consumed: t.Boolean(),
    action: t.String(),
})

const ACTION_PATTERN = /^[a-z0-9][a-z0-9:_-]*$/
const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const updatePrivacyBodySchema = t.Object({
    is_private: t.Optional(
        t.Boolean({ description: "Send one of is_private or isPrivate." }),
    ),
    isPrivate: t.Optional(
        t.Boolean({ description: "Alias: send one of is_private or isPrivate." }),
    ),
})

function validatePatch(input: {
    display_name?: string
    bio?: string | null
    avatar_url?: string | null
    username?: string
    profile_completed?: boolean
    dietary_allergens?: string[] | null
}): MeProfilePatch {
    const patch: MeProfilePatch = {}
    if (input.display_name !== undefined) {
        const name = input.display_name.trim()
        if (name.length === 0) failField("display_name", "Display name is required.")
        patch.display_name = name
    }
    if (input.bio !== undefined) patch.bio = input.bio
    if (input.avatar_url !== undefined) patch.avatar_url = input.avatar_url
    if (input.username !== undefined) {
        patch.username = validateUsername(input.username)
    }
    if (input.profile_completed !== undefined) {
        patch.profile_completed = input.profile_completed
    }
    if (input.dietary_allergens !== undefined) {
        patch.dietary_allergens =
            input.dietary_allergens === null
                ? null
                : validateDietaryAllergens(input.dietary_allergens)
    }
    if (Object.keys(patch).length === 0) {
        failField("body", "At least one editable profile field is required.")
    }
    return patch
}

function profileResponse(profile: MeProfile) {
    return { profile }
}

type PasswordHasher = (password: string) => Promise<string>

function sharedPasswordHasher(): PasswordHasher {
    const config = authConfig as unknown as {
        emailAndPassword?: { password?: { hash?: PasswordHasher } }
    }
    const hash = config.emailAndPassword?.password?.hash
    if (typeof hash !== "function") {
        throw new Error("The shared password hasher is not configured")
    }
    return hash
}

async function hashPassword(password: string, field = "password"): Promise<string> {
    validatePasswordPolicyMessage(password, field)
    const hash = sharedPasswordHasher()
    try {
        return await hash(password)
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message.startsWith("Password must contain")) {
            failField(field, message)
        }
        throw error
    }
}

async function removeOrRefuse(userId: string, method: SignInMethod): Promise<void> {
    const outcome = await removeSignInMethod(userId, method)
    if (outcome === "not_found") throw new ApiError("not_found")
    if (outcome === "last_method") throw new ApiError("last_sign_in_method")
}

export function registerMeRoutes(app: AnyElysia): void {
    app.get(
        "/v1/me",
        async ({ viewer }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const profile = await loadProfile(viewer.id)
            if (!profile) throw new ApiError("not_found")
            return { ...profileResponse(profile), email: viewer.email }
        },
        {
            auth: "session",
            response: { 200: meResponseSchema },
            detail: { tags: ["me"], summary: "Read the caller's own profile" },
        },
    )

    app.patch(
        "/v1/me",
        async ({ viewer, body }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const patch = validatePatch(body as Parameters<typeof validatePatch>[0])
            if (patch.username !== undefined) {
                const taken = await usernameIsTaken(patch.username, viewer.id)
                if (taken) {
                    failField("username", "Username is already taken.")
                }
            }
            try {
                const profile = await updateProfile(viewer.id, patch)
                if (!profile) throw new ApiError("not_found")
                return { success: true, profile }
            } catch (error) {
                if (isUniqueViolation(error)) {
                    failField("username", "Username is already taken.")
                }
                throw error
            }
        },
        {
            auth: "session",
            body: patchMeBodySchema,
            response: { 200: updateMeResponseSchema },
            detail: { tags: ["me"], summary: "Edit the caller's own profile" },
        },
    )

    app.get(
        "/v1/me/username-available",
        async ({ query }) => {
            const username = query.username.trim().toLowerCase()
            if (username.length < 3) return { available: false }
            const taken = await usernameIsTaken(username)
            return { available: !taken }
        },
        {
            auth: "public",
            query: usernameAvailableQuerySchema,
            response: { 200: usernameAvailableResponseSchema },
            rateLimit: { ...USERNAME_AVAILABILITY_RATE_LIMIT },
            detail: {
                tags: ["me"],
                summary: "Check whether a username is available",
            },
        },
    )

    app.get(
        "/v1/me/privacy",
        async ({ viewer }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            return { is_private: await loadPrivacy(viewer.id) }
        },
        {
            auth: "session",
            response: { 200: privacyResponseSchema },
            detail: { tags: ["me"], summary: "Read the caller's privacy setting" },
        },
    )

    app.patch(
        "/v1/me/privacy",
        async ({ viewer, body }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const input = body as { is_private?: boolean; isPrivate?: boolean }
            const next = input.is_private ?? input.isPrivate
            if (typeof next !== "boolean") {
                failField("is_private", "A boolean is_private value is required.")
            }
            const isPrivate = await updatePrivacy(viewer.id, next)
            return { is_private: isPrivate }
        },
        {
            auth: "session",
            body: updatePrivacyBodySchema,
            response: { 200: privacyResponseSchema },
            detail: { tags: ["me"], summary: "Change the caller's privacy setting" },
        },
    )

    app.get(
        "/v1/me/auth-methods",
        async ({ viewer }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            return loadAuthMethods(viewer.id)
        },
        {
            auth: "session",
            response: { 200: authMethodsResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Read the caller's authentication methods",
            },
        },
    )

    app.post(
        "/v1/me/password",
        async ({ viewer, authSession, body, set }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const input = body as typeof setPasswordBodySchema.static
            const password = input.password ?? input.new_password
            if (typeof password !== "string" || password.length === 0) {
                failField("password", "A password is required.")
            }
            // Here `password` is the new one, so it proves nothing.
            await requireFreshProof({
                userId: viewer.id,
                session: authSession,
                proof: { passkey: input.passkey },
            })
            const hash = await hashPassword(password)
            const saved = await savePasswordHash(viewer.id, hash)
            if (!saved) {
                failField("password", "A password is already set for this account.")
            }
            set.status = 201
            return { success: true, has_password: true }
        },
        {
            auth: "session",
            body: setPasswordBodySchema,
            rateLimit: { ...PROOF_RATE_LIMIT },
            response: { 201: setPasswordResponseSchema },
            detail: { tags: ["me"], summary: "Add a password to the account" },
        },
    )

    app.post(
        "/v1/me/password/change",
        async ({ viewer, authSession, body, request }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const input = body as typeof changePasswordBodySchema.static
            const current = await loadCredentialPassword(viewer.id)
            if (!current) {
                failField("current_password", "This account has no password yet.")
            }
            if (input.current_password === undefined) {
                await requireFreshProof({
                    userId: viewer.id,
                    session: authSession,
                    proof: { passkey: input.passkey },
                })
            } else if (
                !(await verifyAccountPassword(undefined, viewer.id, input.current_password))
            ) {
                failField("current_password", "The current password is not correct.")
            }
            await replacePasswordHash(viewer.id, await hashPassword(input.new_password, "new_password"))
            if (input.revoke_other_sessions) {
                await endOtherSignIns(viewer.id, {
                    sessionId: viewer.sessionId,
                    grant: await loadBearerGrant(request),
                })
            }
            return { success: true }
        },
        {
            auth: "session",
            body: changePasswordBodySchema,
            response: { 200: changePasswordResponseSchema },
            rateLimit: { ...PASSWORD_CHANGE_RATE_LIMIT },
            detail: { tags: ["me"], summary: "Change the account password" },
        },
    )

    app.get(
        "/v1/me/passkeys",
        async ({ viewer }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            return { passkeys: await listPasskeys(viewer.id) }
        },
        {
            auth: "session",
            response: { 200: passkeysResponseSchema },
            detail: { tags: ["me"], summary: "List the caller's passkeys" },
        },
    )

    app.post(
        "/v1/me/proof/passkey-options",
        async ({ viewer }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            return startPasskeyProof(viewer.id)
        },
        {
            auth: "session",
            response: { 200: passkeyOptionsResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Start proving identity with a passkey",
            },
        },
    )

    app.post(
        "/v1/me/passkeys/registration-options",
        async ({ viewer, authSession, body }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const input = body as typeof passkeyOptionsBodySchema.static
            await requireFreshProof({ userId: viewer.id, session: authSession, proof: input })
            return startPasskeyRegistration(viewer.id, input.name)
        },
        {
            auth: "session",
            body: passkeyOptionsBodySchema,
            rateLimit: { ...PROOF_RATE_LIMIT },
            response: { 200: passkeyOptionsResponseSchema },
            detail: { tags: ["me"], summary: "Start adding a passkey" },
        },
    )

    app.post(
        "/v1/me/passkeys",
        async ({ viewer, authSession, body, set }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const input = body as typeof addPasskeyBodySchema.static
            await requireFreshProof({ userId: viewer.id, session: authSession, proof: input })
            const passkey = await addPasskey(viewer.id, input)
            set.status = 201
            return { passkey }
        },
        {
            auth: "session",
            body: addPasskeyBodySchema,
            rateLimit: { ...PROOF_RATE_LIMIT },
            response: { 201: addPasskeyResponseSchema },
            detail: { tags: ["me"], summary: "Finish adding a passkey" },
        },
    )

    app.delete(
        "/v1/me/passkeys/:id",
        async ({ viewer, authSession, params, body }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            await requireFreshProof({
                userId: viewer.id,
                session: authSession,
                proof: (body ?? {}) as typeof proofBodySchema.static & object,
            })
            if (!UUID_PATTERN.test(params.id)) throw new ApiError("not_found")
            await removeOrRefuse(viewer.id, { passkeyId: params.id })
            return { success: true, id: params.id, deleted: true }
        },
        {
            auth: "session",
            params: idParamsSchema,
            body: proofBodySchema,
            rateLimit: { ...PROOF_RATE_LIMIT },
            response: { 200: deletePasskeyResponseSchema },
            detail: { tags: ["me"], summary: "Remove one of the caller's passkeys" },
        },
    )

    app.delete(
        "/v1/me/linked-accounts/:provider",
        async ({ viewer, authSession, params, body }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            await requireFreshProof({
                userId: viewer.id,
                session: authSession,
                proof: (body ?? {}) as typeof proofBodySchema.static & object,
            })
            await removeOrRefuse(viewer.id, { provider: params.provider })
            return { success: true, provider: params.provider, disconnected: true }
        },
        {
            auth: "session",
            params: linkedAccountParamsSchema,
            body: proofBodySchema,
            rateLimit: { ...PROOF_RATE_LIMIT },
            response: { 200: disconnectAccountResponseSchema },
            detail: { tags: ["me"], summary: "Disconnect a Google, Discord or Apple account" },
        },
    )

    app.get(
        "/v1/me/sessions",
        async ({ viewer, request }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            return {
                sessions: await listSignIns(viewer.id, {
                    sessionId: viewer.sessionId,
                    grant: await loadBearerGrant(request),
                }),
            }
        },
        {
            auth: "session",
            response: { 200: sessionsResponseSchema },
            detail: {
                tags: ["me"],
                summary: "List the caller's signed-in devices",
            },
        },
    )

    app.delete(
        "/v1/me/sessions/:id",
        async ({ viewer, params }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            if (!UUID_PATTERN.test(params.id)) throw new ApiError("not_found")
            const revoked = await endSignIn(viewer.id, params.id)
            if (!revoked) throw new ApiError("not_found")
            return { success: true, id: params.id, revoked: true }
        },
        {
            auth: "session",
            params: idParamsSchema,
            response: { 200: revokeSessionResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Sign out one device and revoke its tokens",
            },
        },
    )

    app.post(
        "/v1/me/sessions/revoke-others",
        async ({ viewer, request }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const revoked = await endOtherSignIns(viewer.id, {
                sessionId: viewer.sessionId,
                grant: await loadBearerGrant(request),
            })
            return { success: true, revoked }
        },
        {
            auth: "session",
            response: { 200: revokeOtherSessionsResponseSchema },
            detail: { tags: ["me"], summary: "Sign out every other device" },
        },
    )

    app.get(
        "/v1/me/api-keys",
        async ({ viewer }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            return { api_keys: await loadApiKeys(viewer.id) }
        },
        {
            auth: { staff: true },
            response: { 200: apiKeysResponseSchema },
            detail: { tags: ["me"], summary: "List the caller's API keys" },
        },
    )

    app.post(
        "/v1/me/api-keys",
        async ({ viewer, body, set }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const input = body as {
                name?: string | null
                expires_at?: string | null
                expires_in?: number | null
            }
            const count = await countApiKeys(viewer.id)
            if (count >= MAX_API_KEYS_PER_USER) {
                failField(
                    "api_keys",
                    `Maximum of ${MAX_API_KEYS_PER_USER} API keys allowed.`,
                )
            }
            if (
                input.expires_at !== undefined &&
                input.expires_at !== null &&
                input.expires_in !== undefined &&
                input.expires_in !== null
            ) {
                failField(
                    "expires_at",
                    "Provide either expires_at or expires_in, not both.",
                )
            }
            let expiresAt: Date | null = null
            if (typeof input.expires_at === "string") {
                const parsed = new Date(input.expires_at)
                if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
                    failField("expires_at", "expires_at must be a future date-time.")
                }
                expiresAt = parsed
            } else if (typeof input.expires_in === "number") {
                expiresAt = new Date(Date.now() + input.expires_in * 1000)
            }
            const name =
                typeof input.name === "string" && input.name.trim().length > 0
                    ? input.name.trim()
                    : null
            const rawKey = generateApiKey()
            const apiKey = await insertApiKey({
                id: randomUUID(),
                userId: viewer.id,
                name,
                start: rawKey.slice(0, 6),
                keyHash: hashApiKey(rawKey),
                expiresAt,
            })
            set.status = 201
            return { key: rawKey, api_key: apiKey }
        },
        {
            auth: { staff: true },
            body: createApiKeyBodySchema,
            response: { 201: createApiKeyResponseSchema },
            detail: { tags: ["me"], summary: "Create an API key" },
        },
    )

    app.delete(
        "/v1/me/api-keys/:id",
        async ({ viewer, params }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            if (!UUID_PATTERN.test(params.id)) throw new ApiError("not_found")
            const deleted = await deleteApiKey(viewer.id, params.id)
            if (!deleted) throw new ApiError("not_found")
            return { success: true, id: params.id, deleted: true }
        },
        {
            auth: { staff: true },
            params: idParamsSchema,
            response: { 200: deleteApiKeyResponseSchema },
            detail: { tags: ["me"], summary: "Delete one of the caller's API keys" },
        },
    )

    app.get(
        "/v1/me/confirmations/status",
        async ({ viewer }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const methods = await loadAuthMethods(viewer.id)
            const available: string[] = []
            if (methods.has_passkey) available.push("passkey")
            if (methods.has_password) available.push("password")
            return {
                has_passkey: methods.has_passkey,
                has_password: methods.has_password,
                has_totp: false as const,
                preferred_method: available[0] ?? null,
                available_methods: available,
                unavailable_methods: ["totp"],
                totp: methods.totp,
            }
        },
        {
            auth: "session",
            response: { 200: confirmationStatusResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Which confirmation methods the caller can use",
            },
        },
    )

    app.post(
        "/v1/me/confirmations",
        async ({ viewer, body, set }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const input = body as {
                action: string
                method?: string
                password?: string
                passkey?: typeof passkeyProofSchema.static
            }
            if (!ACTION_PATTERN.test(input.action)) {
                failField("action", "action must name a lowercase action.")
            }
            const methods = await loadAuthMethods(viewer.id)
            let method = input.method
            if (method === undefined) {
                if (input.password !== undefined) method = "password"
                else if (methods.has_passkey) method = "passkey"
                else {
                    failField("method", "A confirmation method is required.")
                }
            }
            if (method === "totp") {
                failField(
                    "method",
                    "TOTP is unavailable: the provider plugin is not installed.",
                )
            }
            if (method === "password") {
                if (!methods.has_password) {
                    failField("method", "No password is configured for this account.")
                }
                if (typeof input.password !== "string" || input.password.length === 0) {
                    failField("password", "A password is required.")
                }
                if (!(await verifyAccountPassword(undefined, viewer.id, input.password))) {
                    failField("password", "Invalid password.")
                }
            } else if (method === "passkey") {
                if (!methods.has_passkey) {
                    failField("method", "No passkey is configured for this account.")
                }
                if (!input.passkey) {
                    failField("passkey", "A passkey assertion is required.")
                }
                if (!(await verifyPasskeyProof(viewer.id, input.passkey))) {
                    failField("passkey", "The passkey could not be verified.")
                }
            } else {
                failField("method", `Unknown confirmation method: ${String(method)}`)
            }

            const token = randomBytes(32).toString("base64url")
            const expiresAt = new Date(
                Date.now() + CONFIRMATION_TTL_SECONDS * 1000,
            )
            const store = createConfirmationStore()
            await store.issue({
                token,
                userId: viewer.id,
                action: input.action,
                expiresAt,
            })
            set.status = 201
            return {
                confirmation_id: token,
                confirmation_token: token,
                token,
                action: input.action,
                expires_at: expiresAt.toISOString(),
            }
        },
        {
            auth: "session",
            rateLimit: { ...PROOF_RATE_LIMIT },
            body: issueConfirmationBodySchema,
            response: { 201: issueConfirmationResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Confirm a sensitive action and issue a single-use token",
            },
        },
    )

    app.post(
        "/v1/me/confirmations/verify",
        async ({ viewer, body }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const input = body as {
                action: string
                confirmation_token?: string
                token?: string
                confirmation_id?: string
            }
            if (!ACTION_PATTERN.test(input.action)) {
                failField("action", "action must name a lowercase action.")
            }
            const token =
                input.confirmation_token ?? input.token ?? input.confirmation_id
            if (typeof token !== "string" || token.length === 0) {
                failField("confirmation_token", "A confirmation token is required.")
            }
            const store = createConfirmationStore()
            const result = await store.consume({
                token,
                userId: viewer.id,
                action: input.action,
            })
            if (result === "expired") {
                failField(
                    "confirmation_token",
                    "expired",
                    "Confirmation has expired.",
                )
            }
            if (result === "action_mismatch") {
                failField(
                    "confirmation_token",
                    "action_mismatch",
                    "Confirmation is not valid for this action.",
                )
            }
            if (result === "not_found") {
                failField(
                    "confirmation_token",
                    "not_found",
                    "Confirmation is invalid or already used.",
                )
            }
            return { valid: true, consumed: true, action: input.action }
        },
        {
            auth: "session",
            body: verifyConfirmationBodySchema,
            response: { 200: verifyConfirmationResponseSchema },
            detail: {
                tags: ["me"],
                summary: "Verify and consume a single-use action confirmation",
            },
        },
    )
    app.get(
        "/v1/me/blog-posts",
        async ({ viewer, query }) => {
            if (!viewer) throw new ApiError("unauthenticated")
            const params = (query ?? {}) as Record<string, unknown>
            const pagination = parsePagination(params)
            const result = await listWriterBlogPosts({
                authorId: viewer.id,
                ...pagination,
                status: typeof params.status === "string" ? params.status : undefined,
                category:
                    typeof params.category === "string" ? params.category : undefined,
                search: typeof params.search === "string" ? params.search : undefined,
            })
            return {
                data: result.data,
                total: result.total,
                page: result.page,
                page_size: result.page_size,
                has_more: result.has_more,
            }
        },
        {
            auth: "session",
            query: meBlogPostsQuerySchema,
            response: { 200: meBlogPostsResponseSchema },
            detail: {
                tags: ["me"],
                summary: "List the caller's own blog posts including drafts",
            },
        },
    )

}
