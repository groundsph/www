import { ApiError } from "../contract"

export interface StructuredLinkTarget {
    type: string
    slug?: string
    id?: string
    params: Record<string, string>
}

const ALLOWED_HOSTS = new Set(["grounds.ph", "www.grounds.ph"])

const TRACKING_PARAMS = new Set([
    "fbclid",
    "gclid",
    "igshid",
    "ref",
])

function isTrackingParam(name: string): boolean {
    const lower = name.toLowerCase()
    return lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)
}

function invalidUrl(message: string): ApiError {
    return new ApiError("validation_failed", {
        details: {
            issues: [{ path: "url", message }],
        },
    })
}

function target(
    type: string,
    fields: { slug?: string; id?: string } = {},
    params: Record<string, string> = {},
): StructuredLinkTarget {
    const result: StructuredLinkTarget = { type, ...fields, params }
    return result
}

export function resolveSharedLink(rawUrl: string): StructuredLinkTarget {
    let url: URL
    try {
        url = new URL(rawUrl)
    } catch {
        throw invalidUrl("The url must be an absolute URL.")
    }

    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw invalidUrl("The url must use http or https.")
    }
    if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
        throw invalidUrl("The url must point at grounds.ph or www.grounds.ph.")
    }

    const queryParams: Record<string, string> = {}
    for (const [key, value] of url.searchParams.entries()) {
        if (!isTrackingParam(key)) queryParams[key] = value
    }

    const segments = url.pathname
        .split("/")
        .filter((segment) => segment.length > 0)
        .map((segment) => {
            try {
                return decodeURIComponent(segment)
            } catch {
                throw invalidUrl("The url contains an invalid path segment.")
            }
        })

    const withQuery = (params: Record<string, string> = {}) => ({
        ...params,
        ...queryParams,
    })

    if (segments.length === 0) {
        return target("home", {}, withQuery())
    }

    const [first, second, third, fourth] = segments

    if (first === "cafes") {
        if (second === "location" && third && fourth) {
            return target("cafe_location", {}, {
                province: third,
                city: fourth,
                ...queryParams,
            })
        }
        if (!second) {
            return target("cafe_list", {}, withQuery())
        }
        if (third === "menu" && segments.length === 3) {
            return target("cafe", { slug: second }, withQuery({ view: "menu" }))
        }
        if (segments.length === 2) {
            return target("cafe", { slug: second }, withQuery())
        }
        return target("unknown", {}, { path: url.pathname })
    }

    if (first === "blog") {
        if (second && segments.length === 2) {
            return target("blog", { slug: second }, withQuery())
        }
        return target("blog_list", {}, withQuery())
    }

    if (first === "community") {
        if (second === "crawls" && third && segments.length === 3) {
            return target("crawl", { slug: third }, withQuery())
        }
        if (second === "events" && third && segments.length === 3) {
            return target("event", { id: third }, withQuery())
        }
        if (second && segments.length === 2) {
            return target("collection", { slug: second }, withQuery())
        }
        return target("community", {}, withQuery())
    }

    if (first === "profile" && second && segments.length === 2) {
        return target("profile", { slug: second }, withQuery())
    }

    if (first === "map" && segments.length === 1) {
        return target("map", {}, withQuery())
    }

    if (first === "search" && segments.length === 1) {
        return target("search", {}, withQuery())
    }

    return target("unknown", {}, { path: url.pathname })
}
