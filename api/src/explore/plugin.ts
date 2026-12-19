import { t } from "elysia"
import { failValidation } from "../query"
import { CLIENT_ADDRESS_HEADER } from "../rate-limit"
import { getCityLandingCafes } from "./city-listing"
import { getDailyFeatured, getLocationFeatured } from "./featured"
import { getHiddenGemStatsBySlug } from "./hidden-gems"
import { getCafeMonthlyLeaderboard } from "./leaderboard"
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
        { query: nearbyQuery, auth: "public" },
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
        { query: mapQuery, auth: "public" },
    )

    app.get(
        "/v1/explore/featured/daily",
        async () => jsonResource(await getDailyFeatured(now())),
        { auth: "public" },
    )

    app.get(
        "/v1/explore/featured/location",
        async ({ query }) =>
            jsonResource(await getLocationFeatured(query.city, query.region, now())),
        { query: locationFeaturedQuery, auth: "public" },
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
        { query: leaderboardQuery, auth: "public" },
    )

    app.get(
        "/v1/explore/hidden-gems/:slug",
        async ({ params }) => getHiddenGemStatsBySlug(params.slug, now()),
        { auth: "public" },
    )

    app.get(
        "/v1/explore/weather",
        async ({ query }) => {
            const result = await getCurrentWeather(query.lat, query.lng)
            return result ?? { weather: null, label: null }
        },
        { query: coordinatesQuery, auth: "public" },
    )

    app.get("/v1/explore/locations", () => PHILIPPINES_LOCATIONS, {
        auth: "public",
    })

    app.get(
        "/v1/explore/locations/reverse",
        async ({ query }) => reverseGeocodeAndMatch(query.lat, query.lng),
        {
            query: coordinatesQuery,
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
        { body: parseMapsUrlBody, auth: "public" },
    )

    app.get(
        "/v1/cafes/locations/:province/:city",
        async ({ params }) => getCityLandingCafes(params.province, params.city),
        { auth: "public" },
    )

    return app
}
