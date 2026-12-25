export interface PersistedToolCall {
    id?: string
    toolName: string
    params: unknown
    result: unknown
    error?: { code: string; message: string; issues?: unknown }
}

export interface ChatCafeCardEvent {
    id: string
    slug: string
    title: string
    coverImageUrl: string | null
    city: string | null
    province: string | null
    rating: number | null
    reviewCount: number | null
    lat: number | null
    lng: number | null
    /** Price level, "budget" to "luxury"; null when the lookup has none. */
    price: string | null
    filters: string[]
    flags: string[]
    custom?: string
}

export interface CardContextEvent {
    queryType: "search" | "nearby" | "top_rated" | "details" | "compare" | "unknown"
    title?: string
    subtitle?: string
    custom?: string
}

export interface CrawlDraftEvent {
    title: string
    description?: string
    isPublic: boolean
    items: Array<{
        cafeId: string
        name: string
        slug: string
        thumbnail: string | null
        cityMunicipality: string | null
        region: string | null
        lat: number | null
        lng: number | null
        sortOrder: number
        note: string | null
    }>
}

const CRAWL_KEYWORDS = ["crawl", "route", "trail", "itinerary", "tour"]
const MAX_CRAWL_ITEMS = 8

function asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null
    return value as Record<string, unknown>
}

function stringField(record: Record<string, unknown>, ...keys: string[]): string | null {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === "string" && value.trim().length > 0) return value
    }
    return null
}

function numberField(record: Record<string, unknown>, ...keys: string[]): number | null {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === "number" && Number.isFinite(value)) return value
    }
    return null
}

function buildFilters(cafe: Record<string, unknown>): string[] {
    const filters: string[] = []
    if (cafe.hasWifi === true) filters.push("WiFi")
    if (cafe.hasSockets === true) filters.push("Sockets")
    if (cafe.isWorkFriendly === true) filters.push("Work-friendly")
    if (cafe.isPetFriendly === true) filters.push("Pet-friendly")
    if (cafe.servesFood === true) filters.push("Food")
    if (cafe.hasOutdoorSeating === true) filters.push("Outdoor")
    return filters
}

function buildFlags(cafe: Record<string, unknown>): string[] {
    const flags: string[] = []
    if (cafe.isHalalCertified === true) flags.push("Halal")
    return flags
}

function toCard(cafe: Record<string, unknown>, custom?: string): ChatCafeCardEvent {
    return {
        id: String(cafe.id ?? cafe.slug ?? ""),
        slug: String(cafe.slug ?? ""),
        title: String(cafe.name ?? cafe.title ?? ""),
        coverImageUrl:
            typeof cafe.thumbnail === "string"
                ? cafe.thumbnail
                : typeof cafe.coverImageUrl === "string"
                  ? cafe.coverImageUrl
                  : null,
        city: stringField(cafe, "city", "cityMunicipality"),
        province: stringField(cafe, "province"),
        rating: numberField(cafe, "rating"),
        reviewCount: numberField(cafe, "reviews", "totalReviews", "reviewCount"),
        lat: numberField(cafe, "lat"),
        lng: numberField(cafe, "lng"),
        price: stringField(cafe, "price"),
        filters: buildFilters(cafe),
        flags: buildFlags(cafe),
        ...(custom ? { custom } : {}),
    }
}

function cardContextFor(
    toolName: string,
    params: Record<string, unknown>,
): CardContextEvent {
    if (toolName === "get_nearby_cafes") {
        return {
            queryType: "nearby",
            title: "Near you",
            subtitle: "Based on your location",
            custom: "Near you",
        }
    }
    if (toolName === "get_top_rated") {
        return {
            queryType: "top_rated",
            title: typeof params.city === "string" ? params.city : "Top rated",
            subtitle: "Top rated cafes",
            custom: "Top rated",
        }
    }
    if (toolName === "query_cafes") {
        const label =
            (typeof params.city === "string" && params.city) ||
            (typeof params.province === "string" && params.province) ||
            (typeof params.region === "string" && params.region) ||
            "Search results"
        return {
            queryType: "search",
            title: label,
            subtitle: "Matching cafes",
            custom: label,
        }
    }
    if (toolName === "get_cafe_by_slug") {
        return { queryType: "details", subtitle: "Cafe details", custom: "Cafe details" }
    }
    if (toolName === "compare_cafes") {
        return { queryType: "compare", subtitle: "Cafe comparison", custom: "Compare" }
    }
    return { queryType: "unknown" }
}

function cafeListFromRecord(record: PersistedToolCall): Record<string, unknown>[] | null {
    const result = record.result
    if (!result || typeof result !== "object") return null
    if (record.toolName === "query_cafes" || record.toolName === "find_cafes_with_feature") {
        const cafes = (result as { cafes?: unknown }).cafes
        if (Array.isArray(cafes)) {
            return cafes
                .map((cafe) => asRecord(cafe))
                .filter((cafe): cafe is Record<string, unknown> => cafe !== null)
        }
    }
    if (
        record.toolName === "get_nearby_cafes" ||
        record.toolName === "get_top_rated" ||
        record.toolName === "find_hidden_gems" ||
        record.toolName === "list_cities"
    ) {
        if (Array.isArray(result)) {
            return result
                .map((cafe) => asRecord(cafe))
                .filter((cafe): cafe is Record<string, unknown> => cafe !== null)
        }
    }
    if (record.toolName === "get_cafe_by_slug") {
        const cafe = asRecord(result)
        return cafe ? [cafe] : null
    }
    if (record.toolName === "compare_cafes") {
        const compare = asRecord(result)
        if (!compare) return null
        const a = asRecord(compare.cafeA ?? compare.cafe_a)
        const b = asRecord(compare.cafeB ?? compare.cafe_b)
        return [a, b].filter((cafe): cafe is Record<string, unknown> => cafe !== null)
    }
    return null
}

export function buildChatCafeCards(records: PersistedToolCall[]): {
    cafes: ChatCafeCardEvent[]
    cardContext?: CardContextEvent
} {
    for (const record of records) {
        if (record.error) continue
        const list = cafeListFromRecord(record)
        if (!list || list.length === 0) continue
        if (
            record.toolName === "find_cafes_with_feature" ||
            record.toolName === "find_hidden_gems" ||
            record.toolName === "list_cities"
        ) {
            if (record.toolName === "list_cities") continue
        }
        const context = cardContextFor(
            record.toolName,
            asRecord(record.params) ?? {},
        )
        const cafes = list
            .map((cafe) => toCard(cafe, context.custom))
            .filter((cafe) => cafe.slug.length > 0 || cafe.title.length > 0)
        if (cafes.length === 0) continue
        return { cafes, cardContext: context }
    }
    return { cafes: [] }
}

function hasCrawlIntent(message: string): boolean {
    const lower = message.toLowerCase()
    return CRAWL_KEYWORDS.some((keyword) => lower.includes(keyword))
}

function parseRequestedCount(message: string, fallback: number): number {
    const match = message.toLowerCase().match(/\b(first|top|closest)\s+(\d+)\b/)
    if (!match) return fallback
    const count = Number.parseInt(match[2], 10)
    if (!Number.isFinite(count) || count <= 0) return fallback
    return Math.min(count, fallback)
}

function parseCrawlSchedule(message: string): { day: string; time: string } {
    const lower = message.toLowerCase()
    const dayMap: Record<string, string> = {
        sunday: "Sunday",
        sun: "Sunday",
        monday: "Monday",
        mon: "Monday",
        tuesday: "Tuesday",
        tue: "Tuesday",
        wednesday: "Wednesday",
        wed: "Wednesday",
        thursday: "Thursday",
        thu: "Thursday",
        friday: "Friday",
        fri: "Friday",
        saturday: "Saturday",
        sat: "Saturday",
    }
    const dayMatch = Object.keys(dayMap).find((day) => lower.includes(day))
    const timeMatch = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/)
    let time = "09:00"
    if (timeMatch) {
        const hour = Number(timeMatch[1]) % 12
        const minute = Number(timeMatch[2] ?? "00")
        const isPm = timeMatch[3] === "pm"
        time = `${String(hour + (isPm ? 12 : 0)).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
    }
    return { day: dayMatch ? dayMap[dayMatch] : "Saturday", time }
}

export function buildChatCrawlDraft(
    records: PersistedToolCall[],
    message: string,
): CrawlDraftEvent | null {
    if (!hasCrawlIntent(message)) return null
    for (const record of records) {
        if (record.error) continue
        const list = cafeListFromRecord(record)
        if (!list || list.length === 0) continue
        const params = asRecord(record.params) ?? {}
        const title = stringField(params, "city", "province", "region")
            ? `${stringField(params, "city", "province", "region")} Coffee Crawl`
            : "Coffee Crawl"
        const requested = parseRequestedCount(
            message,
            Math.min(list.length, MAX_CRAWL_ITEMS),
        )
        const selected = list.slice(0, requested)
        const schedule = parseCrawlSchedule(message)
        const items = selected.map((cafe, index) => ({
            cafeId: String(cafe.id ?? cafe.slug ?? ""),
            name: String(cafe.name ?? cafe.title ?? ""),
            slug: String(cafe.slug ?? ""),
            thumbnail:
                typeof cafe.thumbnail === "string" ? cafe.thumbnail : null,
            cityMunicipality: stringField(cafe, "city", "cityMunicipality"),
            region: stringField(cafe, "region"),
            lat: numberField(cafe, "lat"),
            lng: numberField(cafe, "lng"),
            sortOrder: index,
            note: index === 0 ? `Start at ${schedule.time} on ${schedule.day}` : null,
        }))
        return {
            title,
            description: `${items.length}-stop crawl starting ${schedule.day} at ${schedule.time}.`,
            isPublic: false,
            items,
        }
    }
    return null
}
