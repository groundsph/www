import { describe, it, expect } from "bun:test"
import { getCafeAmenities } from "@/utils/cafe-amenities"

describe("getCafeAmenities", () => {
    it("returns labels only for the amenities the cafe actually has", () => {
        expect(
            getCafeAmenities({
                has_wifi: true,
                has_aircon: true,
                is_pet_friendly: false,
                has_parking: null,
            }),
        ).toEqual(["WiFi", "Aircon"])
    })

    it("keeps a stable display order regardless of object key order", () => {
        expect(
            getCafeAmenities({
                is_pet_friendly: true,
                has_wifi: true,
                has_parking: true,
            }),
        ).toEqual(["WiFi", "Parking", "Pet Friendly"])

        expect(
            getCafeAmenities({
                has_parking: true,
                has_wifi: true,
                is_pet_friendly: true,
            }),
        ).toEqual(["WiFi", "Parking", "Pet Friendly"])
    })

    it("returns an empty list for a cafe with no flags set", () => {
        expect(getCafeAmenities({})).toEqual([])
        expect(getCafeAmenities({ has_wifi: false, has_decaf: null })).toEqual([])
    })

    it("covers every amenity flag the cafe page can show", () => {
        expect(
            getCafeAmenities({
                has_wifi: true,
                has_sockets: true,
                has_parking: true,
                has_aircon: true,
                is_pet_friendly: true,
                has_outdoor_seating: true,
                has_indoor_seating: true,
                has_restroom: true,
                has_bidet: true,
                has_non_dairy: true,
                has_decaf: true,
                is_work_friendly: true,
                is_halal_certified: true,
                has_smoking: true,
                serves_food: true,
            }),
        ).toEqual([
            "WiFi",
            "Power Outlets",
            "Parking",
            "Aircon",
            "Pet Friendly",
            "Outdoor Seating",
            "Indoor Seating",
            "Restroom",
            "Bidet",
            "Non-Dairy Milk",
            "Decaf",
            "Work Friendly",
            "Halal Certified",
            "Smoking Area",
            "Serves Food",
        ])
    })
})
