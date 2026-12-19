import type { DifferentialContext, DifferentialOperation } from "@/utils/differential"
import { blogOperations } from "./blog"

async function selectPublicUsername(ctx: DifferentialContext): Promise<string> {
    const rows = await ctx.query<{ username: string }>(
        `select username
           from "user"
          where username is not null
            and coalesce(is_private, false) = false
          order by username
          limit 1`,
    )
    const username = rows[0]?.username
    if (!username) {
        throw new Error("No public profile username found in the target database")
    }
    return username
}

function normalizeProfile(value: unknown): unknown {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value
    const profile = value as Record<string, unknown>
    if (!Array.isArray(profile.badges)) return profile
    return {
        ...profile,
        badges: [...profile.badges].sort((left, right) => {
            const a = String((left as { id?: unknown })?.id ?? "")
            const b = String((right as { id?: unknown })?.id ?? "")
            return a.localeCompare(b)
        }),
    }
}

/**
 * Operations compared by the differential harness.
 *
 * Endpoint tickets register a read or write operation here so the same
 * operation can be driven through the API and the System and compared on
 * demand. Keep this list out of the default test suite and CI: the harness is
 * run at parity acceptance and on demand with `bun run differential`.
 */
export const operations: DifferentialOperation[] = [
    {
        name: "users:public-profile",
        kind: "read",
        description:
            "A public profile read through the website's getProfileByUsername and GET /v1/users/:username",
        input: {},
        system: async (_input, ctx) => {
            const username = await selectPublicUsername(ctx)
            const previous = process.env.DATABASE_URL
            process.env.DATABASE_URL = ctx.databaseUrl
            try {
                const { getProfileByUsername } = await import("@/app/api/actions/profile")
                return await getProfileByUsername(username)
            } finally {
                if (previous === undefined) delete process.env.DATABASE_URL
                else process.env.DATABASE_URL = previous
            }
        },
        api: async (_input, ctx) => {
            const username = await selectPublicUsername(ctx)
            const response = await ctx.fetch(
                `${ctx.apiBaseUrl}/v1/users/${encodeURIComponent(username)}`,
            )
            if (!response.ok) {
                throw new Error(
                    `API returned ${response.status}: ${await response.text()}`,
                )
            }
            return await response.json()
        },
        normalize: normalizeProfile,
    },
    ...blogOperations,
]
