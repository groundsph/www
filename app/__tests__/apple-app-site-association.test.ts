import { describe, expect, it } from "bun:test"
import nextConfig from "@/next.config"
import { GET } from "@/app/.well-known/apple-app-site-association/route"

const AASA_PATH = "/.well-known/apple-app-site-association"

describe("apple-app-site-association", () => {
    for (const host of ["grounds.ph", "www.grounds.ph"]) {
        it(`is served as JSON with status 200 and no redirect from ${host}`, async () => {
            const response = await GET(
                new Request(`https://${host}${AASA_PATH}`),
            )

            expect(response.status).toBe(200)
            expect(response.headers.get("content-type")).toBe("application/json")
            expect(response.headers.get("location")).toBeNull()

            const body = (await response.json()) as {
                applinks: { details: Array<{ appIDs: string[] }> }
                webcredentials: { apps: string[] }
            }
            expect(Array.isArray(body.applinks.details)).toBe(true)
            expect(body.applinks.details[0].appIDs.length).toBeGreaterThan(0)
            expect(body.webcredentials.apps.length).toBeGreaterThan(0)
            expect(body.webcredentials.apps[0]).toBe(
                body.applinks.details[0].appIDs[0],
            )
        })
    }

    it("has no redirect configured for the associated-domains path", async () => {
        const redirects = (await nextConfig.redirects?.()) ?? []
        for (const redirect of redirects) {
            expect(redirect.source).not.toBe(AASA_PATH)
            expect(redirect.source).not.toContain("apple-app-site-association")
            expect(redirect.source).not.toContain(".well-known")
        }
    })
})
