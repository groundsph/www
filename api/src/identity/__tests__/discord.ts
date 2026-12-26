import { spyOn } from "bun:test"
import { randomBytes, randomUUID } from "node:crypto"

export function cookiesOf(response: Response): string {
    return response.headers
        .getSetCookie()
        .filter((value) => !/max-age=0/i.test(value))
        .map((value) => value.split(";")[0])
        .join("; ")
}

/** Plays Discord's part: the only thing replaced is its network. */
export async function returnFromDiscord(
    app: { handle(request: Request): Promise<Response> },
    started: Response,
    query: Record<string, string>,
    createdEmails: string[],
) {
    const providerState = new URL(started.headers.get("location")!).searchParams.get("state")!
    const email = `provider-${randomUUID()}@example.test`
    createdEmails.push(email)
    const realFetch = globalThis.fetch
    const network = spyOn(globalThis, "fetch").mockImplementation((async (
        input: string | URL | Request,
        init?: RequestInit,
    ) => {
        const url = String(input instanceof Request ? input.url : input)
        if (url.startsWith("https://discord.com/api/oauth2/token")) {
            return Response.json({ access_token: "discord-access", token_type: "Bearer" })
        }
        if (url.startsWith("https://discord.com/api/users/%40me")) {
            return Response.json({
                id: String(BigInt(`0x${randomBytes(8).toString("hex")}`)),
                username: "provider-test",
                discriminator: "0",
                global_name: "Provider Test",
                avatar: null,
                email,
                verified: true,
            })
        }
        return realFetch(input, init)
    }) as typeof fetch)
    try {
        const search = new URLSearchParams({ ...query, state: providerState })
        return await app.handle(
            new Request(`http://localhost/v1/auth/callback/discord?${search}`, {
                headers: { cookie: cookiesOf(started) },
            }),
        )
    } finally {
        network.mockRestore()
    }
}
