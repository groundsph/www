import { WIDGET_IMAGE_WIDTHS } from "./limits"

const CDN_HOST = "cdn.grounds.ph"
const PLACEHOLDER_SENTINEL = "placeholder"
const PLACEHOLDER_IMAGE_URL = "https://cdn.grounds.ph/cafes/placeholder.jpg"

/**
 * Turn a stored image URL into a sized widget image address. Images hosted on
 * `cdn.grounds.ph` go through Cloudflare Image Resizing at the requested pixel
 * width; external URLs pass through unchanged so they still resolve directly.
 */
export function sizedImageUrl(
    source: string | null | undefined,
    width: number,
): string | null {
    if (source === null || source === undefined) return null
    const trimmed = String(source).trim()
    if (!trimmed) return null
    const target = trimmed === PLACEHOLDER_SENTINEL ? PLACEHOLDER_IMAGE_URL : trimmed
    try {
        const url = new URL(target)
        if (url.protocol !== "https:" && url.protocol !== "http:") return target
        if (url.hostname !== CDN_HOST) return target
        if (url.pathname.startsWith("/cdn-cgi/image/")) return url.toString()
        return `https://${CDN_HOST}/cdn-cgi/image/width=${width},format=auto${url.pathname}`
    } catch {
        return target
    }
}

function cdnSizedImageUrl(
    source: string | null | undefined,
    width: number,
): string | null {
    const sized = sizedImageUrl(source, width)
    if (sized === null) return null
    try {
        return new URL(sized).hostname === CDN_HOST ? sized : null
    } catch {
        return null
    }
}

export function sizedThumbnailUrl(source: string | null | undefined): string | null {
    return sizedImageUrl(source, WIDGET_IMAGE_WIDTHS.thumbnail)
}

export function sizedCoverUrl(source: string | null | undefined): string | null {
    return cdnSizedImageUrl(source, WIDGET_IMAGE_WIDTHS.cover)
}

export function sizedAvatarUrl(source: string | null | undefined): string | null {
    const sized = sizedImageUrl(source, WIDGET_IMAGE_WIDTHS.avatar)
    if (sized === null) return null
    try {
        return new URL(sized).protocol === "https:" ? sized : null
    } catch {
        return null
    }
}
