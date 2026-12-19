import {
    matchNominatimToLocation,
    type GeocodedLocation,
} from "./location-matcher"

export interface IPLocationResult {
    city: string | null
    region: string | null
    lat: number | null
    lng: number | null
}

export interface ReverseGeocodeResult {
    success: boolean
    data?: {
        region: string | null
        province: string | null
        city: string | null
        area: string | null
        fullAddress: string
    }
    error?: string
}

export interface LocationFetchOptions {
    fetchImpl?: typeof fetch
}

/**
 * Resolve the caller's IP to approximate city/region/coords. Reads only the
 * passed CF-Connecting-IP value — never X-Forwarded-For, a socket address or
 * caller-controlled headers. The result is an estimate, not presence evidence.
 */
export async function getLocationFromIP(
    clientIp: string | null,
    options: LocationFetchOptions = {},
): Promise<IPLocationResult | null> {
    const ip = clientIp?.trim()
    if (!ip) return null

    const fetchImpl = options.fetchImpl ?? globalThis.fetch

    try {
        const response = await fetchImpl(
            `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=city,regionName,lat,lon,status`,
        )
        if (response.ok) {
            const data = (await response.json()) as Record<string, unknown>
            if (data.status === "success") {
                return {
                    city: (data.city as string) || null,
                    region: (data.regionName as string) || null,
                    lat: (data.lat as number) || null,
                    lng: (data.lon as number) || null,
                }
            }
        }
    } catch {
        // Fall through to the secondary provider.
    }

    try {
        const response = await fetchImpl(
            `https://ipinfo.io/${encodeURIComponent(ip)}/json`,
        )
        if (response.ok) {
            const data = (await response.json()) as Record<string, unknown>
            const [lat, lng] = String(data.loc ?? "")
                .split(",")
                .map(Number)
            return {
                city: (data.city as string) || null,
                region: (data.region as string) || null,
                lat: Number.isNaN(lat) ? null : lat,
                lng: Number.isNaN(lng) ? null : lng,
            }
        }
    } catch {
        // Degrade to no location.
    }

    return null
}

export async function reverseGeocodeAndMatch(
    lat: number,
    lng: number,
    options: LocationFetchOptions = {},
): Promise<ReverseGeocodeResult> {
    const fetchImpl = options.fetchImpl ?? globalThis.fetch
    try {
        const response = await fetchImpl(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&addressdetails=1`,
            { headers: { "User-Agent": "GroundsPH/1.0 (+https://grounds.ph)" } },
        )
        if (!response.ok) throw new Error("Nominatim API error")
        const data = await response.json()
        const matched = matchNominatimToLocation(data as GeocodedLocation)
        return { success: true, data: matched }
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : "Unknown error",
        }
    }
}

export async function extractCoordsFromGoogleMapsUrl(
    inputUrl: string,
    options: LocationFetchOptions = {},
): Promise<{ lat: number; lng: number } | null> {
    const fetchImpl = options.fetchImpl ?? globalThis.fetch
    try {
        let fullUrl = inputUrl.trim()

        const isValidCoord = (lat: number, lng: number): boolean =>
            lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180

        const extractFromUrl = (
            url: string,
        ): { lat: number; lng: number } | null => {
            const embedPattern = /!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)/
            const embedMatch = url.match(embedPattern)
            if (embedMatch) {
                const lat = parseFloat(embedMatch[1])
                const lng = parseFloat(embedMatch[2])
                if (!Number.isNaN(lat) && !Number.isNaN(lng) && isValidCoord(lat, lng)) {
                    return { lat, lng }
                }
            }

            const qPattern = /[?&]q=(-?\d+\.?\d*),(-?\d+\.?\d*)/
            const qMatch = url.match(qPattern)
            if (qMatch) {
                const lat = parseFloat(qMatch[1])
                const lng = parseFloat(qMatch[2])
                if (!Number.isNaN(lat) && !Number.isNaN(lng) && isValidCoord(lat, lng)) {
                    return { lat, lng }
                }
            }

            const llPattern = /[?&]ll=(-?\d+\.?\d*),(-?\d+\.?\d*)/
            const llMatch = url.match(llPattern)
            if (llMatch) {
                const lat = parseFloat(llMatch[1])
                const lng = parseFloat(llMatch[2])
                if (!Number.isNaN(lat) && !Number.isNaN(lng) && isValidCoord(lat, lng)) {
                    return { lat, lng }
                }
            }

            const atPattern = /@(-?\d+\.?\d*),(-?\d+\.?\d*)/
            const atMatch = url.match(atPattern)
            if (atMatch) {
                const lat = parseFloat(atMatch[1])
                const lng = parseFloat(atMatch[2])
                if (!Number.isNaN(lat) && !Number.isNaN(lng) && isValidCoord(lat, lng)) {
                    return { lat, lng }
                }
            }

            return null
        }

        if (fullUrl.includes("maps.app.goo.gl") || fullUrl.includes("goo.gl/maps")) {
            const headResponse = await fetchImpl(fullUrl, {
                method: "HEAD",
                redirect: "follow",
            })
            fullUrl = headResponse.url
        }

        const urlResult = extractFromUrl(fullUrl)
        if (urlResult) return urlResult

        const response = await fetchImpl(fullUrl, {
            headers: { "User-Agent": "Mozilla/5.0 (compatible; GroundsPH/1.0)" },
        })
        if (!response.ok) return null

        const html = await response.text()

        const appStatePattern = /,(\d{2,3}\.\d{5,}),(\d{1,2}\.\d{5,})\]/g
        const appStateMatches = [...html.matchAll(appStatePattern)]
        for (const match of appStateMatches) {
            const lng = parseFloat(match[1])
            const lat = parseFloat(match[2])
            if (
                !Number.isNaN(lat) &&
                !Number.isNaN(lng) &&
                lat >= 4 &&
                lat <= 22 &&
                lng >= 116 &&
                lng <= 128
            ) {
                return { lat, lng }
            }
        }

        const reversedPattern = /,(\d{1,2}\.\d{5,}),(\d{2,3}\.\d{5,})\]/g
        const reversedMatches = [...html.matchAll(reversedPattern)]
        for (const match of reversedMatches) {
            const lat = parseFloat(match[1])
            const lng = parseFloat(match[2])
            if (
                !Number.isNaN(lat) &&
                !Number.isNaN(lng) &&
                lat >= 4 &&
                lat <= 22 &&
                lng >= 116 &&
                lng <= 128
            ) {
                return { lat, lng }
            }
        }

        for (const match of appStateMatches) {
            const lng = parseFloat(match[1])
            const lat = parseFloat(match[2])
            if (!Number.isNaN(lat) && !Number.isNaN(lng) && isValidCoord(lat, lng)) {
                return { lat, lng }
            }
        }

        return null
    } catch {
        return null
    }
}
