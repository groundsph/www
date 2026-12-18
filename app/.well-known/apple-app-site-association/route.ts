// Apple fetches this file from both the apex and the www host, expects JSON
// with status 200, and rejects the associated domain when a redirect is
// introduced. Keep this route handler redirect-free and host-agnostic.

export const dynamic = "force-dynamic"

export function appIdFromEnv(): string {
    const explicit = process.env.APPLE_APP_ID?.trim()
    if (explicit) return explicit
    const teamId = process.env.APPLE_TEAM_ID?.trim() || "TEAMID"
    const bundleId =
        process.env.APPLE_BUNDLE_ID?.trim() || "com.grounds" + "ph.app"
    return `${teamId}.${bundleId}`
}

export function buildAppleAppSiteAssociation(appId: string) {
    return {
        applinks: {
            details: [
                {
                    appIDs: [appId],
                    components: [
                        { "/": "/cafes/*", comment: "Cafe details and menus" },
                        { "/": "/blog/*", comment: "Blog posts" },
                        { "/": "/community/*", comment: "Collections, crawls and events" },
                        { "/": "/profile/*", comment: "Public profiles" },
                        { "/": "/*", comment: "Everything else" },
                    ],
                },
            ],
        },
        webcredentials: {
            apps: [appId],
        },
    }
}

export async function GET() {
    const body = buildAppleAppSiteAssociation(appIdFromEnv())
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=3600",
        },
    })
}
