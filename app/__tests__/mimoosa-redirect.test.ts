import { describe, expect, it } from "bun:test"
import nextConfig from "@/next.config"

const SURVIVOR = "/cafes/mimosa-cat-cafe-surigao-city-surigao-del-norte"
const DUPLICATE = "/cafes/mimoosa-cat-cafe-surigao-city-surigao-del-norte"

describe("Mimoosa duplicate cafe redirects", () => {
    it("permanently redirects the duplicate cafe page to the survivor", async () => {
        const redirects = (await nextConfig.redirects?.()) ?? []
        const rule = redirects.find((redirect) => redirect.source === DUPLICATE)
        expect(rule).toBeDefined()
        expect(rule?.destination).toBe(SURVIVOR)
        expect(rule?.statusCode).toBe(301)
    })

    it("permanently redirects the duplicate cafe menu page to the survivor menu", async () => {
        const redirects = (await nextConfig.redirects?.()) ?? []
        const rule = redirects.find(
            (redirect) => redirect.source === `${DUPLICATE}/menu`,
        )
        expect(rule).toBeDefined()
        expect(rule?.destination).toBe(`${SURVIVOR}/menu`)
        expect(rule?.statusCode).toBe(301)
    })
})
