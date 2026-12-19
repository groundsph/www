import { Elysia, t } from "elysia"
import { ApiError } from "../contract/errors"
import { apiPath } from "../platform"
import { failValidation } from "../query/validation"
import {
    CONTACT_RATE_LIMIT,
    defaultContactSender,
    parseContactMessage,
    type ContactOptions,
} from "./contact"
import { submitCafe } from "./repository"

export interface SubmissionsOptions {
    contact?: ContactOptions
}

const nullableString = t.Union([t.String(), t.Null()])

const uploadRefIdSchema = t.Optional(t.String({ maxLength: 64 }))

const menuItemBodySchema = t.Object({
    name: t.String({ minLength: 1, maxLength: 200 }),
    category: t.String({ minLength: 1, maxLength: 100 }),
    price: t.Number({ minimum: 0, maximum: 100_000 }),
    description: t.Optional(t.String({ maxLength: 1000 })),
    image_upload_id: uploadRefIdSchema,
    image_url: t.Optional(t.String({ maxLength: 2048 })),
    is_available: t.Optional(t.Boolean()),
    is_signature: t.Optional(t.Boolean()),
    is_food: t.Optional(t.Boolean()),
    is_hot: t.Optional(t.Boolean()),
    is_cold: t.Optional(t.Boolean()),
    is_vegan: t.Optional(t.Boolean()),
    is_vegetarian: t.Optional(t.Boolean()),
    allergens: t.Optional(t.Array(t.String({ maxLength: 64 }))),
    calories: t.Optional(t.Union([t.Integer({ minimum: 0, maximum: 100_000 }), t.Null()])),
    size_options: t.Optional(
        t.Array(
            t.Object({
                label: t.String({ minLength: 1, maxLength: 100 }),
                price: t.Number({ minimum: 0, maximum: 100_000 }),
            }),
        ),
    ),
})

const cafeSubmissionBodySchema = t.Object({
    name: t.String({ minLength: 1, maxLength: 200 }),
    description: t.Optional(t.String({ maxLength: 300 })),
    region: t.String({ minLength: 1, maxLength: 100 }),
    province: t.String({ minLength: 1, maxLength: 100 }),
    city_municipality: t.String({ minLength: 1, maxLength: 100 }),
    area: t.Optional(t.String({ maxLength: 100 })),
    address_display: t.Optional(t.String({ maxLength: 300 })),
    lat: t.Union([t.Number({ minimum: -90, maximum: 90 }), t.Null()]),
    lng: t.Union([t.Number({ minimum: -180, maximum: 180 }), t.Null()]),
    price_level: t.Union([
        t.Literal("budget"),
        t.Literal("mid"),
        t.Literal("premium"),
        t.Literal("luxury"),
    ]),
    coffee_style: t.Optional(
        t.Union([t.Literal("classic"), t.Literal("artisan"), t.Null()]),
    ),
    payment_methods: t.Optional(t.String({ maxLength: 500 })),
    has_wifi: t.Optional(t.Boolean()),
    has_smoking: t.Optional(t.Boolean()),
    has_sockets: t.Optional(t.Boolean()),
    has_parking: t.Optional(t.Boolean()),
    has_aircon: t.Optional(t.Boolean()),
    is_pet_friendly: t.Optional(t.Boolean()),
    has_outdoor_seating: t.Optional(t.Boolean()),
    has_indoor_seating: t.Optional(t.Boolean()),
    has_restroom: t.Optional(t.Boolean()),
    has_bidet: t.Optional(t.Boolean()),
    has_non_dairy: t.Optional(t.Boolean()),
    has_decaf: t.Optional(t.Boolean()),
    milk_options: t.Optional(t.Array(t.String({ maxLength: 100 }))),
    serves_food: t.Optional(t.Boolean()),
    is_work_friendly: t.Optional(t.Boolean()),
    operating_hours: t.Optional(t.Array(t.Record(t.String(), t.Any()))),
    socials: t.Optional(t.Array(t.Record(t.String(), t.Any()))),
    website_url: t.Optional(t.String({ maxLength: 2048 })),
    phone: t.Optional(t.String({ maxLength: 50 })),
    email: t.Optional(t.String({ maxLength: 320 })),
    specialty: t.Optional(t.Array(t.String({ maxLength: 100 }))),
    tags: t.Optional(t.Array(t.String({ maxLength: 100 }))),
    brew_methods: t.Optional(t.Array(t.String({ maxLength: 100 }))),
    roaster: t.Optional(t.String({ maxLength: 200 })),
    is_hidden_gem: t.Optional(t.Boolean()),
    finding_hint: t.Optional(t.String({ maxLength: 1000 })),
    is_chain: t.Optional(t.Boolean()),
    is_halal_certified: t.Optional(t.Boolean()),
    straw_type: t.Optional(t.String({ maxLength: 50 })),
    straw_type_other: t.Optional(t.String({ maxLength: 100 })),
    thumbnail_upload_id: uploadRefIdSchema,
    thumbnail_url: t.Optional(t.String({ maxLength: 2048 })),
    gallery_upload_ids: t.Optional(
        t.Array(t.String({ maxLength: 64 }), { maxItems: 12 }),
    ),
    gallery_urls: t.Optional(t.Array(t.String({ maxLength: 2048 }), { maxItems: 12 })),
    menu_items: t.Optional(t.Array(menuItemBodySchema, { maxItems: 200 })),
})

const cafeSubmissionResponseSchema = t.Object({
    success: t.Boolean(),
    id: t.String(),
    cafe_id: t.String(),
    slug: t.String(),
    status: t.Literal("pending"),
    is_published: t.Literal(false),
    warnings: t.Array(t.String()),
})

const contactBodySchema = t.Object({
    name: t.String({ minLength: 2, maxLength: 200 }),
    email: t.String({ minLength: 3, maxLength: 320 }),
    subject: t.String({ minLength: 3, maxLength: 300 }),
    message: t.String({ minLength: 10, maxLength: 10_000 }),
})

const contactResponseSchema = t.Object({
    success: t.Boolean(),
})

function readIdempotencyKey(request: Request): string | null {
    const raw = request.headers.get("idempotency-key")
    if (raw === null) return null
    const key = raw.trim()
    if (key.length === 0 || key.length > 255) {
        failValidation(
            "idempotency-key",
            "Idempotency key must be between 1 and 255 characters",
        )
    }
    return key
}

export function submissionsPlugin(options: SubmissionsOptions = {}) {
    const sendContact = options.contact?.send ?? defaultContactSender
    return new Elysia({ name: "grounds-submissions" })
        .post(
            apiPath("/submissions/cafes"),
            async (context: any) => {
                const viewer = context.viewer as { id: string } | null | undefined
                if (!viewer) throw new ApiError("unauthenticated")
                const result = await submitCafe({
                    userId: viewer.id,
                    body: context.body,
                    idempotencyKey: readIdempotencyKey(context.request),
                })
                context.set.status = result.status
                return result.body
            },
            {
                response: { 201: cafeSubmissionResponseSchema },
                auth: "session",
                detail: {
                    tags: ["submissions"],
                    summary: "Submit a new cafe for review",
                    "x-request-body": {
                        contentType: "application/json",
                        required: true,
                        schema: cafeSubmissionBodySchema,
                    },
                },
            } as any,
        )
        .post(
            apiPath("/contact"),
            async (context: any) => {
                const message = parseContactMessage(context.body)
                try {
                    await sendContact(message)
                } catch (error) {
                    console.error(
                        "[api] contact message was accepted but could not be sent",
                        error instanceof Error ? error.message : String(error),
                    )
                }
                return { success: true }
            },
            {
                response: { 200: contactResponseSchema },
                auth: "public",
                rateLimit: { ...CONTACT_RATE_LIMIT },
                detail: {
                    tags: ["contact"],
                    summary: "Send an unauthenticated contact message",
                    "x-request-body": {
                        contentType: "application/json",
                        required: true,
                        schema: contactBodySchema,
                    },
                },
            } as any,
        )
}
