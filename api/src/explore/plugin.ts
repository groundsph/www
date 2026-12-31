import { t } from "elysia"
import { applyPublicReadCacheHeaders, type HeaderBag } from "../contract"
import { failValidation } from "../query"
import { CLIENT_ADDRESS_HEADER } from "../rate-limit"
import { getCityLandingCafes } from "./city-listing"
import { getDailyFeatured, getLocationFeatured } from "./featured"
import { getHiddenGemStatsBySlug } from "./hidden-gems"
import {
    getCafeMonthlyLeaderboard,
    getUserMonthlyLeaderboard,
} from "./leaderboard"
import {
    extractCoordsFromGoogleMapsUrl,
    getLocationFromIP,
    reverseGeocodeAndMatch,
} from "./locations-service"
import { getCafesInBounds } from "./map"
import { getNearbyCafes } from "./nearby"
import { PHILIPPINES_LOCATIONS } from "./philippines"
import { getCurrentWeather } from "./weather-service"

export interface ExploreOptions {
    now?: () => Date
}

type RouteHandler = (context: any) => unknown

/** Structural slice of the Elysia app; the concrete macros live in `app.ts`. */
export interface ExploreRouteApp {
    get(path: string, handler: RouteHandler, options?: any): unknown
    post(path: string, handler: RouteHandler, options?: any): unknown
}

/** Serialise a nullable resource as JSON `null` rather than an empty body. */
function jsonResource<T>(value: T | null): T | Response {
    if (value !== null) return value
    return new Response("null", {
        status: 200,
        headers: { "content-type": "application/json" },
    })
}

function parseNumber(
    value: unknown,
    path: string,
    minimum?: number,
    maximum?: number,
): number {
    const parsed = typeof value === "number" ? value : Number(value)
    if (!Number.isFinite(parsed)) {
        failValidation(path, "Must be a finite number.")
    }
    if (minimum !== undefined && parsed < minimum) {
        failValidation(path, `Must be at least ${minimum}.`)
    }
    if (maximum !== undefined && parsed > maximum) {
        failValidation(path, `Must be at most ${maximum}.`)
    }
    return parsed
}

function firstValue(
    query: Record<string, unknown>,
    keys: readonly string[],
): unknown {
    for (const key of keys) {
        if (query[key] !== undefined && query[key] !== "") return query[key]
    }
    return undefined
}

function readBoolean(value: unknown): boolean {
    if (typeof value === "boolean") return value
    if (typeof value === "string") {
        return ["true", "1", "yes"].includes(value.trim().toLowerCase())
    }
    return false
}

const optionalNumber = t.Optional(t.Numeric())
const optionalString = t.Optional(t.String())

const nearbyQuery = t.Object({
    lat: t.Numeric({ minimum: -90, maximum: 90 }),
    lng: t.Numeric({ minimum: -180, maximum: 180 }),
    limit: optionalNumber,
    radius_meters: optionalNumber,
    radiusMeters: optionalNumber,
    radius: optionalNumber,
    radius_in_meters: optionalNumber,
})

const mapQuery = t.Object({
    sw_lat: optionalNumber,
    sw_lng: optionalNumber,
    ne_lat: optionalNumber,
    ne_lng: optionalNumber,
    swLat: optionalNumber,
    swLng: optionalNumber,
    neLat: optionalNumber,
    neLng: optionalNumber,
    include_chains: optionalString,
    includeChains: optionalString,
    is_24_7: optionalString,
    is_24_7_hours: optionalString,
    isHalalCertified: optionalString,
    is_halal_certified: optionalString,
    isHalal: optionalString,
})

const locationFeaturedQuery = t.Object({
    city: optionalString,
    region: optionalString,
})

const leaderboardQuery = t.Object({
    region: optionalString,
    limit: optionalNumber,
    year_month: optionalString,
    yearMonth: optionalString,
    month: optionalString,
})

const coordinatesQuery = t.Object({
    lat: t.Numeric({ minimum: -90, maximum: 90 }),
    lng: t.Numeric({ minimum: -180, maximum: 180 }),
})

const parseMapsUrlBody = t.Object({
    url: t.String({ minLength: 1, maxLength: 2048 }),
})

const nullableString = t.Union([t.String(), t.Null()])
const nullableNumber = t.Union([t.Number(), t.Null()])
const nullableBoolean = t.Union([t.Boolean(), t.Null()])
const nullableStringArray = t.Union([t.Array(t.String()), t.Null()])
const jsonValue = t.Any()

const cafeCardSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: t.String(),
    gallery: nullableStringArray,
    description: nullableString,
    address_display: t.String(),
    area: nullableString,
    city_municipality: t.String(),
    province: t.String(),
    region: t.String(),
    lat: nullableNumber,
    lng: nullableNumber,
    price_level: nullableString,
    coffee_style: nullableString,
    roaster: nullableString,
    brew_methods: nullableStringArray,
    specialty: nullableStringArray,
    milk_options: nullableStringArray,
    tags: nullableStringArray,
    operating_hours: jsonValue,
    socials: jsonValue,
    phone: nullableString,
    email: nullableString,
    website_url: nullableString,
    payment_methods: nullableString,
    has_wifi: nullableBoolean,
    has_smoking: nullableBoolean,
    has_sockets: nullableBoolean,
    has_aircon: nullableBoolean,
    has_parking: nullableBoolean,
    has_outdoor_seating: nullableBoolean,
    has_indoor_seating: nullableBoolean,
    has_restroom: nullableBoolean,
    has_bidet: nullableBoolean,
    has_non_dairy: nullableBoolean,
    has_decaf: nullableBoolean,
    is_pet_friendly: nullableBoolean,
    is_work_friendly: nullableBoolean,
    serves_food: nullableBoolean,
    is_active: nullableBoolean,
    is_published: nullableBoolean,
    is_verified: nullableBoolean,
    is_claimed: nullableBoolean,
    owner_ids: nullableStringArray,
    contributor_id: nullableString,
    featured_until: nullableString,
    is_hidden_gem: t.Boolean(),
    finding_hint: nullableString,
    is_chain: t.Boolean(),
    is_halal_certified: t.Boolean(),
    straw_type: t.String(),
    straw_type_other: t.String(),
    created_at: nullableString,
    updated_at: nullableString,
    average_rating: nullableNumber,
    total_reviews: nullableNumber,
})

const nearbyCafeSchema = t.Object({
    id: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: t.String(),
    distance: t.Number(),
    address: t.String(),
    city: nullableString,
    lat: nullableNumber,
    lng: nullableNumber,
    priceLevel: nullableString,
    averageRating: nullableNumber,
    totalReviews: nullableNumber,
    operatingHours: jsonValue,
    hasWifi: nullableBoolean,
    hasSockets: nullableBoolean,
    hasAircon: nullableBoolean,
    isPetFriendly: nullableBoolean,
    hasOutdoorSeating: nullableBoolean,
    isWorkFriendly: nullableBoolean,
})

const leaderboardEntrySchema = t.Object({
    rank: t.Number(),
    cafeId: t.String(),
    name: t.String(),
    slug: t.String(),
    thumbnail: t.String(),
    region: t.String(),
    score: t.Number(),
    visitCount: t.Number(),
    reviewCount: t.Number(),
    avgRating: nullableNumber,
    nationwideRank: nullableNumber,
})

const leaderboardResponseSchema = t.Object({
    leaderboard: t.Array(leaderboardEntrySchema),
    selectedMonth: t.String(),
    region: nullableString,
})

const userLeaderboardEntrySchema = t.Object({
    userId: t.String(),
    username: t.String(),
    displayName: t.String(),
    avatarUrl: nullableString,
    is_supporter: t.Optional(t.Boolean()),
    rank: t.Number(),
    score: t.Number(),
    visitCount: t.Number(),
    cafesVisited: t.Number(),
})

const userLeaderboardResponseSchema = t.Object({
    leaderboard: t.Array(userLeaderboardEntrySchema),
    selectedMonth: t.String(),
    region: nullableString,
})

const hiddenGemResponseSchema = t.Object({
    isHiddenGem: t.Boolean(),
    hiddenGemSince: nullableString,
    lastEvaluatedPeriod: nullableString,
    graduatedAt: nullableString,
    currentMonthVisitors: t.Number(),
    previousMonthVisitors: t.Number(),
})

const locationsTreeSchema = t.Object({
    regions: t.Array(
        t.Object({
            name: t.String(),
            provinces: t.Array(
                t.Object({
                    name: t.String(),
                    cities: t.Array(t.String()),
                }),
            ),
        }),
    ),
})

const reverseGeocodeResponseSchema = t.Object({
    success: t.Boolean(),
    data: t.Optional(
        t.Object({
            region: nullableString,
            province: nullableString,
            city: nullableString,
            area: nullableString,
            fullAddress: t.String(),
        }),
    ),
    error: t.Optional(t.String()),
})

const ipLocationSchema = t.Union([
    t.Object({
        city: nullableString,
        region: nullableString,
        lat: nullableNumber,
        lng: nullableNumber,
    }),
    t.Null(),
])

const coordinatesSchema = t.Union([
    t.Object({
        lat: t.Number(),
        lng: t.Number(),
    }),
    t.Null(),
])

const weatherSummarySchema = t.Object({
    tempC: t.Number(),
    feelsLikeC: t.Number(),
    humidity: t.Number(),
    precipMM: t.Number(),
    condition: t.String(),
    weatherCode: t.Number(),
})

const weatherResponseSchema = t.Object({
    weather: t.Union([weatherSummarySchema, t.Null()]),
    label: nullableString,
})

const featuredResponseSchema = t.Union([cafeCardSchema, t.Null()])

export function registerExploreRoutes(
    app: ExploreRouteApp,
    options: ExploreOptions = {},
): ExploreRouteApp {
    const now = options.now ?? (() => new Date())

    app.get(
        "/v1/explore/nearby",
        async ({ query }) => {
            const q = query as Record<string, unknown>
            const limit =
                q.limit === undefined
                    ? 5
                    : parseNumber(q.limit, "limit", 1, 100)
            const radiusRaw = firstValue(q, [
                "radius_meters",
                "radiusMeters",
                "radius",
                "radius_in_meters",
            ])
            const radius =
                radiusRaw === undefined
                    ? 150
                    : parseNumber(radiusRaw, "radius_meters", 0, 100000)
            return getNearbyCafes(
                Number(query.lat),
                Number(query.lng),
                Math.trunc(limit),
                radius,
            )
        },
        {
            query: nearbyQuery,
            response: { 200: t.Array(nearbyCafeSchema) },
            auth: "public",
        },
    )

    app.get(
        "/v1/explore/map",
        async ({ query }) => {
            const q = query as Record<string, unknown>
            const swLatRaw = firstValue(q, ["sw_lat", "swLat"])
            const swLngRaw = firstValue(q, ["sw_lng", "swLng"])
            const neLatRaw = firstValue(q, ["ne_lat", "neLat"])
            const neLngRaw = firstValue(q, ["ne_lng", "neLng"])
            if (swLatRaw === undefined) failValidation("sw_lat", "Required.")
            if (swLngRaw === undefined) failValidation("sw_lng", "Required.")
            if (neLatRaw === undefined) failValidation("ne_lat", "Required.")
            if (neLngRaw === undefined) failValidation("ne_lng", "Required.")

            return getCafesInBounds({
                swLat: parseNumber(swLatRaw, "sw_lat", -90, 90),
                swLng: parseNumber(swLngRaw, "sw_lng", -180, 180),
                neLat: parseNumber(neLatRaw, "ne_lat", -90, 90),
                neLng: parseNumber(neLngRaw, "ne_lng", -180, 180),
                includeChains: readBoolean(
                    firstValue(q, ["include_chains", "includeChains"]),
                ),
                is_24_7: readBoolean(
                    firstValue(q, ["is_24_7", "is_24_7_hours"]),
                ),
                isHalalCertified: readBoolean(
                    firstValue(q, [
                        "isHalalCertified",
                        "is_halal_certified",
                        "isHalal",
                    ]),
                ),
            })
        },
        {
            query: mapQuery,
            response: { 200: t.Array(cafeCardSchema) },
            auth: "public",
        },
    )

    app.get(
        "/v1/explore/featured/daily",
        async () => jsonResource(await getDailyFeatured(now())),
        { response: { 200: featuredResponseSchema }, auth: "public" },
    )

    app.get(
        "/v1/explore/featured/location",
        async ({ query }) =>
            jsonResource(await getLocationFeatured(query.city, query.region, now())),
        {
            query: locationFeaturedQuery,
            response: { 200: featuredResponseSchema },
            auth: "public",
        },
    )

    app.get(
        "/v1/explore/leaderboards/cafes",
        async ({ query }) => {
            const q = query as Record<string, unknown>
            const limit =
                q.limit === undefined
                    ? 20
                    : parseNumber(q.limit, "limit", 1, 100)
            const yearMonth = (q.year_month ??
                q.yearMonth ??
                q.month ??
                null) as string | null
            return getCafeMonthlyLeaderboard(
                query.region ?? null,
                Math.trunc(limit),
                yearMonth,
                { now: now() },
            )
        },
        {
            query: leaderboardQuery,
            response: { 200: leaderboardResponseSchema },
            auth: "public",
        },
    )

    app.get(
        "/v1/explore/leaderboards/users",
        async ({ query }) => {
            const q = query as Record<string, unknown>
            const limit =
                q.limit === undefined || q.limit === ""
                    ? 20
                    : Math.max(
                          1,
                          Math.min(
                              100,
                              Math.trunc(parseNumber(q.limit, "limit")),
                          ),
                      )
            const yearMonth = (q.year_month ??
                q.yearMonth ??
                q.month ??
                null) as string | null
            const result = await getUserMonthlyLeaderboard(
                (query.region as string | null | undefined) ?? null,
                limit,
                yearMonth,
                { now: now() },
            )
            return {
                ...result,
                leaderboard: result.leaderboard.map((entry) => ({
                    userId: entry.userId,
                    username: entry.username,
                    displayName: entry.displayName,
                    avatarUrl: entry.avatarUrl,
                    is_supporter: entry.isSupporter,
                    rank: entry.rank,
                    score: entry.score,
                    visitCount: entry.visitCount,
                    cafesVisited: entry.cafesVisited,
                })),
            }
        },
        {
            query: leaderboardQuery,
            response: { 200: userLeaderboardResponseSchema },
            auth: "public",
        },
    )

    app.get(
        "/v1/explore/hidden-gems/:slug",
        async ({ params }) => getHiddenGemStatsBySlug(params.slug, now()),
        { response: { 200: hiddenGemResponseSchema }, auth: "public" },
    )

    app.get(
        "/v1/explore/weather",
        async ({ query }) => {
            const result = await getCurrentWeather(query.lat, query.lng)
            return result ?? { weather: null, label: null }
        },
        {
            query: coordinatesQuery,
            response: { 200: weatherResponseSchema },
            auth: "public",
        },
    )

    app.get(
        "/v1/explore/locations",
        ({
            request,
            set,
        }: {
            request: Request
            set: { headers: HeaderBag }
        }) => {
            applyPublicReadCacheHeaders(set.headers, request)
            return PHILIPPINES_LOCATIONS
        },
        {
            response: { 200: locationsTreeSchema },
            auth: "public",
        },
    )

    app.get(
        "/v1/explore/locations/reverse",
        async ({ query }) => reverseGeocodeAndMatch(query.lat, query.lng),
        {
            query: coordinatesQuery,
            response: { 200: reverseGeocodeResponseSchema },
            auth: "public",
            rateLimit: {
                scope: "explore-reverse-geocode",
                limit: 30,
                windowMs: 60_000,
            },
        },
    )

    app.get(
        "/v1/explore/locations/from-ip",
        async ({ request }) => {
            const ip = request.headers.get(CLIENT_ADDRESS_HEADER)
            return jsonResource(await getLocationFromIP(ip))
        },
        {
            response: { 200: ipLocationSchema },
            auth: "public",
            rateLimit: {
                scope: "explore-locations-from-ip",
                limit: 60,
                windowMs: 60_000,
            },
        },
    )

    app.post(
        "/v1/explore/locations/parse-maps-url",
        async ({ body }) =>
            jsonResource(await extractCoordsFromGoogleMapsUrl(body.url)),
        {
            body: parseMapsUrlBody,
            response: { 200: coordinatesSchema },
            auth: "public",
        },
    )

    app.get(
        "/v1/cafes/locations/:province/:city",
        async ({
            params,
            request,
            set,
        }: {
            params: { province: string; city: string }
            request: Request
            set: { headers: HeaderBag }
        }) => {
            const cafes = await getCityLandingCafes(
                params.province,
                params.city,
            )
            applyPublicReadCacheHeaders(set.headers, request)
            return cafes
        },
        { response: { 200: t.Array(cafeCardSchema) }, auth: "public" },
    )

    return app
}
