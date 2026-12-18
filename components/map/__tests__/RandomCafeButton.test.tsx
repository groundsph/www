import { describe, it, expect, mock, afterEach } from "bun:test"
import { render, fireEvent, waitFor, cleanup } from "@testing-library/react"
import { createElement } from "react"

const getCafeMenuItems = mock(async () => [
    {
        id: "item-1",
        name: "Iced Spanish Latte",
        price: 180,
        isSignature: true,
        isAvailable: true,
        isFood: false,
        isHot: false,
        isCold: true,
        sortOrder: 1,
    },
    {
        id: "item-2",
        name: "Hot Barako",
        price: 120,
        isSignature: true,
        isAvailable: true,
        isFood: false,
        isHot: true,
        isCold: false,
        sortOrder: 2,
    },
])

mock.module("@/app/api/actions/weather", () => ({
    getCafeMenuItems,
}))

mock.module("@/app/api/actions/cafe", () => ({
    getAllCafes: mock(async () => []),
}))

mock.module("next/image", () => ({
    default: ({ src, alt, ...rest }: Record<string, unknown>) =>
        createElement("img", { src: String(src), alt: String(alt), ...rest }),
}))

mock.module("@/hooks/useUserLocation", () => ({
    useUserLocation: () => ({
        location: { lat: 10.3157, lng: 123.8854 },
        loading: false,
        error: null,
        permissionState: "granted",
        refresh: () => {},
    }),
}))

mock.module("@/hooks/useHaptics", () => ({
    useHaptics: () => ({ trigger: () => {} }),
}))

mock.module("@/components/weather/WeatherProvider", () => ({
    useWeather: () => ({
        weather: {
            label: "35°C · Sunny",
            weather: {
                tempC: 35,
                feelsLikeC: 38,
                humidity: 55,
                precipMM: 0,
                condition: "Sunny",
                weatherCode: 113,
            },
        },
        isLoading: false,
        setLocation: () => {},
    }),
}))

import RandomCafeButton from "@/components/map/RandomCafeButton"

const CAFE = {
    id: "cafe-1",
    name: "Kapi Corner",
    slug: "kapi-corner",
    thumbnail: null,
    address_display: "Gorordo Ave, Cebu City",
    lat: 10.3157,
    lng: 123.8854,
    average_rating: 4.6,
    total_reviews: 12,
    price_level: "₱₱",
    operating_hours: null,
    payment_methods: "cash, gcash",
    has_wifi: true,
    has_aircon: true,
    has_sockets: false,
    is_pet_friendly: true,
}

describe("RandomCafeButton roll card", () => {
    afterEach(() => {
        cleanup()
        mock.clearAllMocks()
    })

    it("shows the rolled cafe's recommended item, payment methods and amenities", async () => {
        const { getByTitle, findByText, queryByText } = render(
            <RandomCafeButton cafes={[CAFE as never]} />,
        )

        fireEvent.click(getByTitle("Pick a random cafe nearby"))

        // The roll settles on the only nearby cafe and reads its menu.
        await findByText("Kapi Corner")
        await waitFor(() => expect(getCafeMenuItems).toHaveBeenCalledWith("cafe-1"))

        // Recommended item — a signature fitting the hot weather.
        await findByText("Iced Spanish Latte")

        // Payment methods, normalized for display.
        await findByText("GCash")
        await findByText("Cash")

        // Amenities the cafe has, and none of the flags it lacks.
        await findByText("WiFi")
        await findByText("Aircon")
        await findByText("Pet Friendly")
        expect(queryByText("Power Outlets")).toBeNull()
    })
})
