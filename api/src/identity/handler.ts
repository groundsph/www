import { auth } from "@/lib/auth-config"

export const AUTH_MOUNT_PATH = "/v1/auth"
export const BETTER_AUTH_BASE_PATH = "/api/auth"

export function rewriteAuthRequestForBetterAuth(request: Request): Request {
    const url = new URL(request.url)
    const suffix = url.pathname === "/" ? "" : url.pathname
    url.pathname = `${BETTER_AUTH_BASE_PATH}${suffix}`
    return new Request(url.toString(), request)
}

export function handleAuthRequest(request: Request): Promise<Response> {
    return auth.handler(rewriteAuthRequestForBetterAuth(request))
}
