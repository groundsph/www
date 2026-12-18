import { describe, expect, test } from "bun:test"

describe("API test runner", () => {
    test("runs tests without the website's browser DOM preload", () => {
        const globals = globalThis as Record<string, unknown>
        expect(globals.document).toBeUndefined()
        expect(globals.window).toBeUndefined()
        expect(globals.HTMLElement).toBeUndefined()
        expect(globals.HTMLCanvasElement).toBeUndefined()
    })
})
