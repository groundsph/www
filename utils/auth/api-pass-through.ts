import { apiBaseUrl } from "@/utils/api-base-url"
import {
    VISITOR_ADDRESS_HEADER,
    signVisitorAddress,
    visitorAddress,
} from "@/utils/auth/visitor-address"

const TIMEOUT_MS = 30_000
/** The API's own request body limit (`api/src/contract/plugin.ts`). */
const MAX_BODY_BYTES = 10 * 1024 * 1024

/** Connection headers, plus whatever the edge in front of the website added. */
const NOT_FORWARDED =
    /^(connection|keep-alive|transfer-encoding|upgrade|te|trailer|expect|host|content-length|accept-encoding|cdn-loop|forwarded|x-real-ip|true-client-ip|cf-.*|proxy-.*|x-forwarded-.*)$/

function forwardedHeaders(incoming: Headers): Headers {
    const headers = new Headers()
    for (const [name, value] of incoming) {
        if (name !== VISITOR_ADDRESS_HEADER && !NOT_FORWARDED.test(name)) {
            headers.append(name, value)
        }
    }
    headers.set("accept-encoding", "identity")
    const address = visitorAddress(incoming)
    if (address) headers.set(VISITOR_ADDRESS_HEADER, signVisitorAddress(address))
    return headers
}

/** The request's body, or `null` once it proves to be over the limit. */
async function cappedBody(request: Request): Promise<Blob | null> {
    if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let total = 0
    const reader = request.body?.getReader()
    while (reader) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > MAX_BODY_BYTES) {
            await reader.cancel().catch(() => undefined)
            return null
        }
        chunks.push(new Uint8Array(value))
    }
    return new Blob(chunks)
}

/** Answers one of the website's `/api/auth/*` requests from the API's `/v1/auth/*`. */
export async function passAuthToApi(request: Request): Promise<Response> {
    const { pathname, search } = new URL(request.url)
    const target = `${apiBaseUrl()}${pathname.replace(/^\/api\/auth/, "/v1/auth")}${search}`
    const headers = forwardedHeaders(request.headers)
    let body: Blob | undefined
    if (request.method !== "GET") {
        const read = await cappedBody(request)
        if (!read) {
            return Response.json(
                { code: "PAYLOAD_TOO_LARGE", message: "That request is too large." },
                { status: 413 },
            )
        }
        body = read
    }
    let answer: Response
    try {
        answer = await fetch(target, {
            method: request.method,
            headers,
            body,
            redirect: "manual",
            cache: "no-store",
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)]),
        })
    } catch (error) {
        if (request.signal.aborted) throw error
        console.error(`Sign-in request to ${apiBaseUrl()} failed:`, error)
        return Response.json(
            {
                code: "AUTH_SERVICE_UNAVAILABLE",
                message: "Could not reach the sign-in service. Please try again.",
            },
            { status: 502 },
        )
    }
    const answerHeaders = new Headers(answer.headers)
    // `fetch` has already undone any encoding these describe.
    answerHeaders.delete("content-encoding")
    answerHeaders.delete("content-length")
    answerHeaders.delete("transfer-encoding")
    answerHeaders.delete("connection")
    return new Response(answer.body, {
        status: answer.status,
        statusText: answer.statusText,
        headers: answerHeaders,
    })
}
