import { describe, it, expect, mock } from "bun:test"
import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { CafeWithRatings } from "@/utils/types/extra"
import type { CafeMenuItem } from "@/utils/types/owner"

const Empty = () => null
const noop = async () => undefined
const EMPTY_MENU_TEXT = "Know what they serve? Add the menu."

mock.module("next/link", () => ({
    default: ({
        href,
        children,
        ...rest
    }: {
        href: string
        children: ReactNode
    }) => createElement("a", { href, ...rest }, children),
}))
mock.module("next/dynamic", () => ({ default: () => Empty }))
mock.module("next/image", () => ({
    default: ({ src, alt }: Record<string, unknown>) =>
        createElement("img", { src: String(src), alt: String(alt) }),
}))
mock.module("@/components/layout/AuthProvider", () => ({
    useAuth: () => ({
        user: null,
        profile: null,
        isAdmin: false,
        isWriter: false,
        isOwner: false,
        isLoading: false,
        refreshProfile: noop,
    }),
}))
mock.module("@/hooks/useCafeActions", () => ({
    useCafeActions: () => ({
        user: null,
        isVisited: false,
        isFavorite: false,
        isInWishlist: false,
        visitCount: 0,
        visitedToday: false,
        isCheckingIn: false,
        currentCompanions: [],
        checkIn: noop,
        updateCheckInCompanions: noop,
        toggleVisited: noop,
        toggleFavorite: noop,
        toggleWishlist: noop,
    }),
}))
mock.module("@/hooks/useHaptics", () => ({
    useHaptics: () => ({ trigger: () => {} }),
}))
mock.module("@/utils/analytics", () => ({
    trackCafePageView: () => {},
}))
mock.module("@/app/api/actions/cafe", () => ({
    getReviewsByCafeIdPaginated: async () => ({ reviews: [], hasMore: false }),
}))
mock.module("@/components/cafe/CafeHero", () => ({ default: Empty }))
mock.module("@/components/cafe/CafeSidebar", () => ({ default: Empty }))
mock.module("@/components/cafe/CafeEditBanner", () => ({ default: Empty }))
mock.module("@/components/cafe/CafeDiscounts", () => ({ default: Empty }))
mock.module("@/components/cafe/CafeTabs", () => ({
    default: ({ tabContent }: { tabContent: { menu: ReactNode } }) =>
        createElement("div", null, tabContent.menu),
}))
mock.module("@/components/cafe/CafeMobileContent", () => ({
    AboutTabContent: Empty,
    DetailsTabContent: Empty,
}))
mock.module("@/components/reviews/ReviewModal", () => ({ default: Empty }))
mock.module("@/components/reviews/ReviewItem", () => ({ default: Empty }))
mock.module("@/components/ui/MarkdownRender", () => ({ default: Empty }))
mock.module("@/components/modal/ClaimCafeModal", () => ({ default: Empty }))
mock.module("@/components/history/ContributionHistoryModal", () => ({ default: Empty }))
mock.module("@/components/collections/AddToCollectionModal", () => ({ default: Empty }))
mock.module("@/components/ui/MilestoneCelebration", () => ({ default: Empty }))
mock.module("@/components/checkin/GroupCheckInModal", () => ({ default: Empty }))

import CafeDetails from "@/components/cafe/CafeDetails"

const CAFE: CafeWithRatings = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Ticket Demo Cafe",
    slug: "ticket-demo-cafe",
    description: "A cozy specialty coffee bar.",
    address_display: "12 Mabini Street, Cebu City",
    city_municipality: "Cebu City",
    province: "Cebu",
    region: "Central Visayas",
    area: "Cebu City",
    lat: 10.3157,
    lng: 123.8854,
    thumbnail: "https://cdn.grounds.ph/cafe.webp",
    gallery: [],
    operating_hours: [],
    socials: [],
    is_active: true,
    is_published: true,
    is_verified: true,
    is_claimed: false,
    owner_ids: null,
    contributor_id: null,
    price_level: "mid",
    coffee_style: "artisan",
    has_wifi: true,
    has_smoking: false,
    has_sockets: true,
    has_parking: false,
    has_aircon: false,
    is_pet_friendly: false,
    has_outdoor_seating: false,
    has_indoor_seating: false,
    has_restroom: false,
    has_bidet: false,
    has_non_dairy: false,
    has_decaf: false,
    is_work_friendly: true,
    serves_food: true,
    is_hidden_gem: false,
    finding_hint: null,
    is_chain: false,
    is_halal_certified: false,
    straw_type: null,
    straw_type_other: null,
    badge_stamp_url: null,
    brew_methods: null,
    created_at: null,
    updated_at: null,
    email: null,
    featured_until: null,
    milk_options: null,
    payment_methods: null,
    phone: null,
    roaster: null,
    specialty: [],
    tags: [],
    website_url: null,
    average_rating: null,
    total_reviews: 0,
    story: null,
}

function menuItem(overrides: Partial<CafeMenuItem> = {}): CafeMenuItem {
    return {
        id: "22222222-2222-4222-8222-222222222222",
        cafe_id: CAFE.id,
        category: "Coffee",
        name: "Spanish Latte",
        description: "Double shot with condensed milk",
        price: 160,
        image_url: null,
        is_signature: false,
        is_showcased: false,
        is_available: true,
        is_food: false,
        is_hot: true,
        is_cold: true,
        calories: null,
        is_vegan: false,
        is_vegetarian: false,
        allergens: null,
        size_options: null,
        last_updated_by: null,
        community_submitted: false,
        sort_order: 0,
        created_at: null,
        updated_at: null,
        ...overrides,
    }
}

function renderCafe(menuItems: CafeMenuItem[]) {
    return renderToStaticMarkup(
        createElement(CafeDetails, {
            cafe: CAFE,
            initialReviews: [],
            initialHasMore: false,
            menuItems,
        }),
    )
}

function count(html: string, text: string) {
    return html.split(text).length - 1
}

describe("CafeDetails empty menu states", () => {
    it("renders both empty states with the prompt, Suggest and Scan, and no menu link", () => {
        for (const menuItems of [[], [menuItem({ is_available: false })]]) {
            const html = renderCafe(menuItems)

            expect(count(html, EMPTY_MENU_TEXT)).toBe(2)
            expect(count(html, "Log an Item")).toBe(2)
            expect(count(html, "Scan Menu")).toBe(2)
            expect(html).not.toContain(`/cafes/${CAFE.slug}/menu`)
        }
    })

    it("renders the menu and its link when an item is available", () => {
        const html = renderCafe([menuItem()])

        expect(html).not.toContain(EMPTY_MENU_TEXT)
        expect(html).toContain("Spanish Latte")
        expect(html).toContain(`/cafes/${CAFE.slug}/menu`)
    })
})
