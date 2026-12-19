import { t } from "elysia"

const nullableString = t.Union([t.String(), t.Null()])

const sizeOptionSchema = t.Object({
    label: t.String(),
    price: t.Number(),
})

export const searchQuerySchema = t.Object({
    q: t.Optional(
        t.String({
            maxLength: 200,
            description:
                "Search text. In unified search, @ narrows to people and # to menu items.",
        }),
    ),
    query: t.Optional(
        t.String({
            maxLength: 200,
            description: "Alias of q.",
        }),
    ),
    limit: t.Optional(
        t.String({
            description: "Maximum rows returned per entity.",
        }),
    ),
})

export const cafeSearchRowSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    address_display: t.String(),
    thumbnail: nullableString,
    city_municipality: t.String(),
    province: t.String(),
    region: t.String(),
})

export const userSearchRowSchema = t.Object({
    id: t.String(),
    username: t.String(),
    display_name: t.String(),
    avatar_url: nullableString,
    bio: nullableString,
    is_supporter: t.Boolean(),
})

export const blogSearchRowSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    excerpt: nullableString,
    cover_image: nullableString,
    published_at: nullableString,
})

export const crawlSearchRowSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    description: nullableString,
    cover_image: nullableString,
})

export const collectionSearchRowSchema = t.Object({
    id: t.String(),
    title: t.String(),
    slug: t.String(),
    description: nullableString,
    cover_image: nullableString,
})

export const eventSearchRowSchema = t.Object({
    id: t.String(),
    title: t.String(),
    description: nullableString,
    location_name: nullableString,
    start_date: t.String(),
})

export const menuItemSearchRowSchema = t.Object({
    id: t.String(),
    cafe_id: t.String(),
    cafe_name: t.String(),
    cafe_slug: t.String(),
    name: t.String(),
    category: t.String(),
    price: t.Number(),
    description: nullableString,
    is_available: t.Boolean(),
    is_food: t.Boolean(),
    is_hot: t.Boolean(),
    is_cold: t.Boolean(),
    is_vegan: t.Boolean(),
    is_vegetarian: t.Boolean(),
    size_options: t.Union([t.Array(sizeOptionSchema), t.Null()]),
    image_url: nullableString,
})

export const unifiedSearchResponseSchema = t.Object({
    query: t.String(),
    prefix: t.Union([t.Literal("@"), t.Literal("#"), t.Null()]),
    cafes: t.Array(cafeSearchRowSchema),
    users: t.Array(userSearchRowSchema),
    blogs: t.Array(blogSearchRowSchema),
    crawls: t.Array(crawlSearchRowSchema),
    collections: t.Array(collectionSearchRowSchema),
    events: t.Array(eventSearchRowSchema),
    menu_items: t.Array(menuItemSearchRowSchema),
})

export const communitySearchResponseSchema = t.Object({
    blogs: t.Array(blogSearchRowSchema),
    crawls: t.Array(crawlSearchRowSchema),
    collections: t.Array(collectionSearchRowSchema),
    events: t.Array(eventSearchRowSchema),
})
