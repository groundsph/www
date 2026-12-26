import { afterEach, describe, expect, it, mock } from "bun:test"
import { cleanup, render } from "@testing-library/react"
import nextConfig from "@/next.config"

let pathname = "/"

mock.module("next/navigation", () => ({ usePathname: () => pathname }))
mock.module("next/script", () => ({
    default: (props: Record<string, unknown>) => (
        <div
            data-testid='analytics-script'
            data-src={props.src as string}
            data-skip={props["data-skip-patterns"] as string}
        />
    ),
}))

import Analytics from "@/components/layout/Analytics"

afterEach(cleanup)

describe("Analytics", () => {
    it("is not loaded on the password reset page, whose URL holds the token", () => {
        pathname = "/auth/reset-password"

        const { queryByTestId } = render(<Analytics />)

        expect(queryByTestId("analytics-script")).toBeNull()
    })

    it("loads elsewhere and is told to skip the password reset page", () => {
        pathname = "/auth"

        const { getByTestId } = render(<Analytics />)

        const script = getByTestId("analytics-script")
        expect(script.dataset.src).toBe("https://stat.ranio.xyz/api/script.js")
        expect(JSON.parse(script.dataset.skip!)).toEqual(["/auth/reset-password"])
    })
})

describe("password reset referrer policy", () => {
    it("never passes the page URL on as a referrer", async () => {
        const rules = await nextConfig.headers!()

        expect(rules).toContainEqual({
            source: "/auth/reset-password",
            headers: [{ key: "Referrer-Policy", value: "strict-origin" }],
        })
    })
})
