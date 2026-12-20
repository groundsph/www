import type { DifferentialContext, DifferentialOperation } from "@/utils/differential"

const DIFF_USER_ID = "00000000-0000-4000-8000-000000000031"
const DIFF_EMAIL = "differential-review-31@example.invalid"
const DIFF_USERNAME = "differential_review_31"
const DIFF_CAFE_ID = "00000000-0000-4000-8000-000000000311"
const DIFF_CAFE_SLUG = "differential-review-31"

const REVIEW_INPUT = {
    rating: 5,
    comment: "Differential review probe",
    images: [
        "https://cdn.grounds.ph/reviews/differential/31-photo-1.webp",
        "https://cdn.grounds.ph/reviews/differential/31-photo-2.webp",
    ],
} as const

async function resetProbe(ctx: DifferentialContext): Promise<void> {
    const idempotencyTable = await ctx.query<{ table: string | null }>(
        `SELECT to_regclass('public.review_idempotency_keys')::text AS table`,
    )
    if (idempotencyTable[0]?.table) {
        await ctx.query(`DELETE FROM review_idempotency_keys WHERE user_id = $1`, [
            DIFF_USER_ID,
        ])
    }
    await ctx.query(`DELETE FROM reviews WHERE user_id = $1`, [DIFF_USER_ID])
    await ctx.query(`DELETE FROM cafes WHERE id = $1`, [DIFF_CAFE_ID])
    await ctx.query(`DELETE FROM "user" WHERE id = $1`, [DIFF_USER_ID])
}

async function seedProbe(ctx: DifferentialContext): Promise<void> {
    await ctx.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed,
             moderator_regions)
         VALUES ($1, $2, $3, $4, 'user', false, true, '{}')`,
        [DIFF_USER_ID, "Differential Review Probe", DIFF_EMAIL, DIFF_USERNAME],
    )
    await ctx.query(
        `INSERT INTO cafes
            (id, name, slug, thumbnail, address_display, city_municipality,
             province, region, price_level, is_test, is_published, is_active)
         VALUES ($1, $2, $3, $4, '31 Differential Street', 'Makati',
                 'Metro Manila', 'NCR', 'mid', false, true, true)`,
        [
            DIFF_CAFE_ID,
            "Differential Review Cafe",
            DIFF_CAFE_SLUG,
            `https://cdn.grounds.ph/cafes/${DIFF_CAFE_SLUG}.webp`,
        ],
    )
}

async function readStoredState(ctx: DifferentialContext): Promise<unknown> {
    const reviews = await ctx.query(
        `SELECT r.cafe_id, c.slug AS cafe_slug, r.user_id, r.rating, r.comment,
                r.images, r.status, r.is_edited, r.is_verified_visit,
                r.is_pinned_by_owner, r.likes_count
           FROM reviews r
           JOIN cafes c ON c.id = r.cafe_id
          WHERE r.user_id = $1
          ORDER BY r.id`,
        [DIFF_USER_ID],
    )
    const user = await ctx.query(
        `SELECT passport, stats
           FROM "user"
          WHERE id = $1`,
        [DIFF_USER_ID],
    )
    const badges = await ctx.query(
        `SELECT b.name
           FROM user_badges ub
           JOIN badge_definitions b ON b.id = ub.badge_id
          WHERE ub.user_id = $1
          ORDER BY b.name`,
        [DIFF_USER_ID],
    )
    return { reviews, user, badges }
}

export const reviewOperations: DifferentialOperation[] = [
    {
        name: "reviews:create",
        kind: "write",
        description:
            "A review with photos created through the System's createReview and the API's createReview leaves the same stored state",
        input: {},
        reset: async (ctx) => {
            await resetProbe(ctx)
        },
        system: async (_input, ctx) => {
            const previousDatabaseUrl = process.env.DATABASE_URL
            const previousResendKey = process.env.RESEND_API_KEY
            process.env.DATABASE_URL = ctx.databaseUrl
            process.env.RESEND_API_KEY ??= "re_differential_placeholder"
            try {
                await seedProbe(ctx)
                const { mock } = await import("bun:test")
                mock.module("@/lib/auth", () => ({
                    auth: { api: { getSession: async () => null } },
                    getCurrentUser: async () => ({
                        id: DIFF_USER_ID,
                        email: DIFF_EMAIL,
                        name: "Differential Review Probe",
                    }),
                }))
                mock.module("next/cache", () => ({
                    revalidatePath: () => {},
                }))
                const { createReview } = await import("@/app/api/actions/review")
                const result = await createReview(
                    DIFF_CAFE_ID,
                    REVIEW_INPUT.rating,
                    REVIEW_INPUT.comment,
                    [...REVIEW_INPUT.images],
                )
                if ("error" in result && result.error) {
                    throw new Error(`System createReview failed: ${result.error}`)
                }
                return result
            } finally {
                if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL
                else process.env.DATABASE_URL = previousDatabaseUrl
                if (previousResendKey === undefined) delete process.env.RESEND_API_KEY
                else process.env.RESEND_API_KEY = previousResendKey
            }
        },
        api: async (_input, ctx) => {
            const previousDatabaseUrl = process.env.DATABASE_URL
            const previousResendKey = process.env.RESEND_API_KEY
            process.env.DATABASE_URL = ctx.databaseUrl
            process.env.RESEND_API_KEY ??= "re_differential_placeholder"
            try {
                await seedProbe(ctx)
                const { createReview } = await import(
                    "../../api/src/reviews/repository"
                )
                const result = await createReview({
                    userId: DIFF_USER_ID,
                    cafeSlug: DIFF_CAFE_SLUG,
                    body: {
                        rating: REVIEW_INPUT.rating,
                        comment: REVIEW_INPUT.comment,
                        images: [...REVIEW_INPUT.images],
                    },
                    idempotencyKey: null,
                })
                return result.body
            } finally {
                if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL
                else process.env.DATABASE_URL = previousDatabaseUrl
                if (previousResendKey === undefined) delete process.env.RESEND_API_KEY
                else process.env.RESEND_API_KEY = previousResendKey
            }
        },
        readStoredState: async (_input, ctx) => readStoredState(ctx),
    },
]

export const operations = reviewOperations
export default reviewOperations
