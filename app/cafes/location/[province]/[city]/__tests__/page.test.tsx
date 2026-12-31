import { describe, it, expect } from "bun:test"
import { buildMetadata } from "@/utils/seo/landing-metadata"

describe("city landing metadata", () => {
  it("builds correct title with city and province", () => {
    const meta = buildMetadata({
      city: "Makati",
      province: "Metro Manila",
      cafeCount: 42,
    })
    expect(meta.title).toContain("Makati")
    expect(meta.title).toContain("Metro Manila")
    expect(meta.description).toContain("42")
  })

  it("does not emit a keywords meta tag", () => {
    const meta = buildMetadata({
      city: "Cebu City",
      province: "Cebu",
      cafeCount: 15,
    })
    expect(meta.keywords).toBeUndefined()
  })

  it("sets canonical to self", () => {
    const meta = buildMetadata({
      city: "Makati",
      province: "Metro Manila",
      cafeCount: 10,
    })
    expect(meta.alternates?.canonical).toContain("/cafes/location/metro-manila/makati")
  })
})
describe("city landing metadata — search visibility", () => {
  it("leaves the brand suffix to the root title template", () => {
    const meta = buildMetadata({
      city: "Makati",
      province: "Metro Manila",
      cafeCount: 42,
    })
    expect(meta.title).toBe("Best Cafes in Makati, Metro Manila")
    expect(meta.openGraph?.title).toBe(
      "Best Cafes in Makati, Metro Manila | GroundsPH",
    )
  })

  it("does not emit a keywords meta tag", () => {
    const meta = buildMetadata({
      city: "Makati",
      province: "Metro Manila",
      cafeCount: 42,
    })
    expect(meta.keywords).toBeUndefined()
  })

  it("keeps a one-cafe city page out of the index", () => {
    const meta = buildMetadata({
      city: "Siquijor",
      province: "Siquijor",
      cafeCount: 1,
    })
    expect(meta.robots).toEqual({ index: false, follow: false })
  })

  it("indexes a city page with several cafes", () => {
    const meta = buildMetadata({
      city: "Cebu City",
      province: "Cebu",
      cafeCount: 12,
    })
    expect(meta.robots).toBeUndefined()
  })
})
