import type { DifferentialContext, DifferentialOperation } from "@/utils/differential"

const DIFF_USER_ID = "00000000-0000-4000-8000-000000000046"
const DIFF_EMAIL = "differential-submission-46@example.invalid"
const DIFF_USERNAME = "differential_submission_46"
const DIFF_NAME = "Differential Submission Probe 46"

const UPLOADS = {
    thumbnail: {
        id: "00000000-0000-4000-8000-000000000461",
        objectPath: "differential/46-thumbnail.webp",
        publicUrl: "https://cdn.grounds.ph/cafes/differential/46-thumbnail.webp",
        filename: "thumbnail.webp",
    },
    galleryOne: {
        id: "00000000-0000-4000-8000-000000000462",
        objectPath: "differential/46-gallery-1.webp",
        publicUrl: "https://cdn.grounds.ph/cafes/differential/46-gallery-1.webp",
        filename: "gallery-1.webp",
    },
    galleryTwo: {
        id: "00000000-0000-4000-8000-000000000463",
        objectPath: "differential/46-gallery-2.webp",
        publicUrl: "https://cdn.grounds.ph/cafes/differential/46-gallery-2.webp",
        filename: "gallery-2.webp",
    },
    menuItem: {
        id: "00000000-0000-4000-8000-000000000464",
        objectPath: "differential/46-menu-item.webp",
        publicUrl: "https://cdn.grounds.ph/cafes/differential/46-menu-item.webp",
        filename: "menu-item.webp",
    },
} as const

const SUBMISSION_FORM = {
    name: DIFF_NAME,
    description: "A cafe submitted by the differential harness.",
    region: "NCR",
    province: "Metro Manila",
    city_municipality: "Makati",
    area: "Poblacion",
    address_display: "46 Differential Street, Poblacion",
    lat: 14.5547,
    lng: 121.0244,
    price_level: "budget",
    coffee_style: "artisan",
    payment_methods: "cash, credit_card",
    has_wifi: true,
    has_smoking: false,
    has_sockets: true,
    has_parking: false,
    has_aircon: true,
    is_pet_friendly: false,
    has_outdoor_seating: true,
    has_indoor_seating: true,
    has_restroom: true,
    has_bidet: false,
    has_non_dairy: true,
    has_decaf: true,
    milk_options: ["oat", "almond"],
    serves_food: true,
    is_work_friendly: true,
    operating_hours: [{ day: "Monday", open: "08:00", close: "17:00" }],
    socials: [{ platform: "instagram", url: "https://instagram.example/probe" }],
    website_url: "https://probe.example",
    phone: "+639171234567",
    email: "probe@example.invalid",
    specialty: ["pour over"],
    tags: ["quiet", "wifi"],
    brew_methods: ["v60", "espresso"],
    roaster: "Probe Roaster",
    is_hidden_gem: false,
    finding_hint: "",
    is_chain: false,
    is_halal_certified: false,
    straw_type: "paper",
    straw_type_other: "",
} as const

const MENU_ITEMS = [
    {
        name: "Probe Cortado",
        category: "Espresso",
        price: 160,
        description: "Equal parts espresso and milk",
        imageUrl: UPLOADS.menuItem.publicUrl,
        isSignature: true,
        isFood: false,
        isHot: true,
        isCold: false,
        isVegan: false,
        isVegetarian: true,
        allergens: ["milk"],
        calories: 120,
        sizeOptions: [
            { label: "8oz", price: 160 },
            { label: "12oz", price: 190 },
        ],
    },
    {
        name: "Probe V60",
        category: "Brewed",
        price: 150,
        description: "Single origin filter coffee",
        imageUrl: null,
        isSignature: false,
        isFood: false,
        isHot: true,
        isCold: false,
        isVegan: true,
        isVegetarian: true,
        allergens: [],
        calories: null,
        sizeOptions: [],
    },
] as const

const API_MENU_ITEMS = MENU_ITEMS.map((item, index) => ({
    name: item.name,
    category: item.category,
    price: item.price,
    description: item.description,
    image_upload_id: item.imageUrl ? UPLOADS.menuItem.id : undefined,
    is_signature: item.isSignature,
    is_food: item.isFood,
    is_hot: item.isHot,
    is_cold: item.isCold,
    is_vegan: item.isVegan,
    is_vegetarian: item.isVegetarian,
    allergens: [...item.allergens],
    calories: item.calories,
    size_options: item.sizeOptions.map((option) => ({ ...option })),
    sort_hint: index,
}))

const API_BODY = {
    ...SUBMISSION_FORM,
    coffee_style: SUBMISSION_FORM.coffee_style,
    thumbnail_upload_id: UPLOADS.thumbnail.id,
    gallery_upload_ids: [UPLOADS.galleryOne.id, UPLOADS.galleryTwo.id],
    menu_items: API_MENU_ITEMS,
}

async function resetProbe(ctx: DifferentialContext): Promise<void> {
    await ctx.query(`DELETE FROM cafes WHERE contributor_id = $1 OR name = $2`, [
        DIFF_USER_ID,
        DIFF_NAME,
    ])
    await ctx.query(
        `DELETE FROM cafe_submission_idempotency_keys WHERE user_id = $1`,
        [DIFF_USER_ID],
    )
    await ctx.query(`DELETE FROM media_uploads WHERE user_id = $1`, [
        DIFF_USER_ID,
    ])
    await ctx.query(`DELETE FROM "user" WHERE id = $1`, [DIFF_USER_ID])
}

async function seedProbe(ctx: DifferentialContext): Promise<void> {
    await ctx.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed, moderator_regions)
         VALUES ($1, $2, $3, $4, 'user', false, true, '{}')`,
        [DIFF_USER_ID, "Differential Submission Probe", DIFF_EMAIL, DIFF_USERNAME],
    )

    for (const upload of Object.values(UPLOADS)) {
        await ctx.query(
            `INSERT INTO media_uploads
                (id, user_id, purpose, bucket, object_path, filename,
                 declared_content_type, declared_size, actual_content_type,
                 actual_size, status, public_url, expires_at, completed_at)
             VALUES ($1, $2, 'cafe_photo', 'cafes', $3, $4,
                     'image/webp', 2048, 'image/webp', 2048,
                     'ready', $5, now() + interval '1 hour', now())`,
            [
                upload.id,
                DIFF_USER_ID,
                upload.objectPath,
                upload.filename,
                upload.publicUrl,
            ],
        )
    }
}

async function readStoredState(ctx: DifferentialContext): Promise<unknown> {
    const cafes = await ctx.query(
        `SELECT
            c.name, c.slug, c.description, c.thumbnail, c.gallery,
            c.address_display, c.area, c.city_municipality, c.province,
            c.region, c.lat, c.lng, c.price_level, c.coffee_style, c.roaster,
            c.brew_methods, c.specialty, c.milk_options, c.tags,
            c.operating_hours, c.socials, c.phone, c.email, c.website_url,
            c.payment_methods, c.has_wifi, c.has_smoking, c.has_sockets,
            c.has_parking, c.has_aircon, c.has_outdoor_seating,
            c.has_indoor_seating, c.has_restroom, c.has_bidet,
            c.has_non_dairy, c.has_decaf, c.is_pet_friendly,
            c.is_work_friendly, c.serves_food, c.is_published, c.is_active,
            c.is_verified, c.is_claimed, c.is_hidden_gem, c.finding_hint,
            c.is_chain, c.is_halal_certified, c.straw_type,
            c.straw_type_other, c.contributor_id
           FROM cafes c
          WHERE c.contributor_id = $1
          ORDER BY c.created_at, c.id`,
        [DIFF_USER_ID],
    )
    const menu = await ctx.query(
        `SELECT
            c.slug, i.name, i.category, i.price, i.description, i.image_url,
            i.is_available, i.is_signature, i.is_food, i.is_hot, i.is_cold,
            i.is_vegan, i.is_vegetarian, i.allergens, i.calories,
            i.size_options, i.sort_order, i.community_submitted
           FROM cafe_menu_items i
           JOIN cafes c ON c.id = i.cafe_id
          WHERE c.contributor_id = $1
          ORDER BY i.sort_order, i.name`,
        [DIFF_USER_ID],
    )
    const contributions = await ctx.query(
        `SELECT c.slug, l.action_type, l.details
           FROM contribution_logs l
           JOIN cafes c ON c.id = l.cafe_id
          WHERE l.user_id = $1
          ORDER BY l.action_type, c.slug`,
        [DIFF_USER_ID],
    )
    return { cafes, menu, contributions }
}

export const submissionOperations: DifferentialOperation[] = [
    {
        name: "submissions:cafe:create",
        kind: "write",
        description:
            "A signed-in cafe submission with photos and staged menu items through the System action and the API repository leaves the same stored state",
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
                    getCurrentUser: async () => ({
                        id: DIFF_USER_ID,
                        email: DIFF_EMAIL,
                        name: "Differential Submission Probe",
                    }),
                }))
                const { submitCafe } = await import("@/app/api/actions/submit")
                const result = await submitCafe(
                    { ...SUBMISSION_FORM, menu_items: [] },
                    UPLOADS.thumbnail.publicUrl,
                    [UPLOADS.galleryOne.publicUrl, UPLOADS.galleryTwo.publicUrl],
                    MENU_ITEMS.map((item) => ({
                        ...item,
                        allergens: [...item.allergens],
                        sizeOptions: item.sizeOptions.map((option) => ({ ...option })),
                    })),
                )
                if (!result.success) {
                    throw new Error(
                        `System submitCafe failed: ${result.error?.message ?? "unknown error"}`,
                    )
                }
                // logContribution is fire-and-forget in the System action.
                const deadline = Date.now() + 1000
                while (Date.now() < deadline) {
                    const rows = await ctx.query<{ count: string }>(
                        `SELECT count(*)::text AS count
                           FROM contribution_logs
                          WHERE user_id = $1`,
                        [DIFF_USER_ID],
                    )
                    if (Number(rows[0]?.count ?? 0) > 0) break
                    await new Promise((resolve) => setTimeout(resolve, 25))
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
            process.env.DATABASE_URL = ctx.databaseUrl
            try {
                await seedProbe(ctx)
                const { submitCafe } = await import(
                    "../../api/src/submissions/repository"
                )
                return await submitCafe({
                    userId: DIFF_USER_ID,
                    body: API_BODY,
                    idempotencyKey: "differential-submission-46",
                })
            } finally {
                if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL
                else process.env.DATABASE_URL = previousDatabaseUrl
            }
        },
        readStoredState: async (_input, ctx) => readStoredState(ctx),
    },
]
