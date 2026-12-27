import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { passAuthToApi } from "../api-pass-through"

const LIMIT = 10 * 1024 * 1024
const secret = process.env.BETTER_AUTH_SECRET

const network = spyOn(globalThis, "fetch")
const logged = spyOn(console, "error")

afterEach(() => {
    network.mockReset()
    logged.mockReset()
    if (secret === undefined) delete process.env.BETTER_AUTH_SECRET
    else process.env.BETTER_AUTH_SECRET = secret
})

const answered = () => network.mockImplementation((async () => new Response("ok")) as never)

function post(body: BodyInit, init: RequestInit = {}): Request {
    return new Request("https://localhost:3000/api/auth/sign-in/email", {
        method: "POST",
        body,
        ...init,
    })
}

function chunks(total: number): ReadableStream<Uint8Array> {
    let sent = 0
    return new ReadableStream({
        pull(controller) {
            if (sent >= total) return controller.close()
            const size = Math.min(1024 * 1024, total - sent)
            sent += size
            controller.enqueue(new Uint8Array(size))
        },
    })
}

async function expectTooLarge(response: Response) {
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE" })
    expect(network).not.toHaveBeenCalled()
}

describe("passAuthToApi", () => {
    test("rejects a declared length over the limit without reading the body", async () => {
        answered()
        const request = post("{}", { headers: { "content-length": String(LIMIT + 1) } })

        await expectTooLarge(await passAuthToApi(request))
        expect(request.bodyUsed).toBe(false)
    })

    test("stops reading an undeclared body at the limit", async () => {
        answered()

        await expectTooLarge(await passAuthToApi(post(chunks(LIMIT + 1))))
    })

    test("forwards a body at the limit intact", async () => {
        answered()

        expect((await passAuthToApi(post(chunks(LIMIT)))).status).toBe(200)
        const sent = network.mock.calls[0]![1]!.body as Blob
        expect(sent.size).toBe(LIMIT)
    })

    test("abandons the hop when the visitor's request is aborted", async () => {
        const visitor = new AbortController()
        let hop: AbortSignal | undefined
        network.mockImplementation((async (_input: unknown, init: RequestInit) => {
            hop = init.signal!
            visitor.abort()
            hop.throwIfAborted()
            return new Response()
        }) as never)

        await expect(passAuthToApi(post("{}", { signal: visitor.signal }))).rejects.toThrow()
        expect(hop?.aborted).toBe(true)
        expect(logged).not.toHaveBeenCalled()
    })

    test("answers 502 when the API cannot be fetched", async () => {
        logged.mockImplementation(() => {})
        network.mockImplementation((async () => {
            throw new TypeError("fetch failed")
        }) as never)

        expect((await passAuthToApi(post("{}"))).status).toBe(502)
    })

    test("does not blame the API for a missing secret", async () => {
        answered()
        delete process.env.BETTER_AUTH_SECRET
        const request = post("{}", { headers: { "cf-connecting-ip": "203.0.113.4" } })

        await expect(passAuthToApi(request)).rejects.toThrow("BETTER_AUTH_SECRET")
    })

    test("does not blame the API for a body that cannot be read", async () => {
        answered()
        const broken = new ReadableStream({
            pull(controller) {
                controller.error(new Error("client went away"))
            },
        })

        await expect(passAuthToApi(post(broken))).rejects.toThrow("client went away")
    })
})
