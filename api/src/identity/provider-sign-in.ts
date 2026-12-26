import { t } from "elysia"
import { auth, trustedNativeClient } from "@/lib/auth-config"
import { apiPath } from "../platform/version"
import { AUTH_MOUNT_PATH } from "./handler"

export const PROVIDER_SIGN_IN_RATE_LIMIT = { limit: 20, windowMs: 60_000 }

const providerStartQuerySchema = t.Object({
    provider: t.Union([t.Literal("google"), t.Literal("discord")]),
    redirect_uri: t.Union(trustedNativeClient.redirectUris.map((uri) => t.Literal(uri))),
    state: t.String({ minLength: 1, maxLength: 512 }),
    code_challenge: t.String({ pattern: "^[A-Za-z0-9_-]{43}$" }),
    code_challenge_method: t.Literal("S256"),
})

type ProviderStartQuery = typeof providerStartQuerySchema.static

interface ProviderSignInRouteHost {
    get(path: string, handler: (context: any) => unknown, hooks: Record<string, unknown>): unknown
}

/**
 * The provider returns the sheet to the authorize step, which turns the session
 * cookie it just received into a code bound to the app's challenge.
 */
async function startProviderSignIn(
    { provider, redirect_uri, state, code_challenge, code_challenge_method }: ProviderStartQuery,
    apiBase: string,
): Promise<Response> {
    const authorize = new URL(`${AUTH_MOUNT_PATH}/oauth2/authorize`, apiBase)
    authorize.search = new URLSearchParams({
        client_id: trustedNativeClient.clientId,
        redirect_uri,
        response_type: "code",
        scope: trustedNativeClient.scopes.join(" "),
        state,
        code_challenge,
        code_challenge_method,
    }).toString()
    const failed = new URL(redirect_uri)
    failed.searchParams.set("state", state)

    const { headers, response } = await auth.api.signInSocial({
        body: {
            provider,
            callbackURL: authorize.toString(),
            errorCallbackURL: failed.toString(),
            disableRedirect: true,
        },
        returnHeaders: true,
    })
    if (!response.url) throw new Error(`${provider} returned no authorization address.`)

    const redirect = new Headers({ location: response.url })
    for (const cookie of headers.getSetCookie()) redirect.append("set-cookie", cookie)
    return new Response(null, { status: 302, headers: redirect })
}

export function registerProviderSignIn(app: unknown, options: { apiBase: string }): void {
    const host = app as ProviderSignInRouteHost

    host.get(
        apiPath("/native-auth/start"),
        (context) => startProviderSignIn(context.query, options.apiBase),
        {
            query: providerStartQuerySchema,
            response: { 302: t.Null() },
            auth: "public",
            rateLimit: PROVIDER_SIGN_IN_RATE_LIMIT,
            detail: {
                tags: ["identity"],
                summary: "Start the app's Google or Discord sign-in in a web sheet",
            },
        },
    )
}
