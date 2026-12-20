import type { DifferentialContext, DifferentialOperation } from "@/utils/differential"
import { blogOperations } from "./blog"
import { cafeOperations } from "./cafes"
import { communityOperations } from "./community-operations"
import { exploreOperations } from "./explore"
import { savedListOperations } from "./saved-lists"
import { reviewOperations } from "./reviews"
import { submissionOperations } from "./submissions"

function limitFromInput(input: unknown): number {
    if (
        input &&
        typeof input === "object" &&
        "limit" in input &&
        typeof (input as { limit?: unknown }).limit === "number"
    ) {
        return (input as { limit: number }).limit
    }
    return 100
}

function sortEventsById(value: unknown): unknown {
    if (!Array.isArray(value)) return value
    return [...value].sort((left, right) => {
        const leftId = String((left as { id?: unknown })?.id ?? "")
        const rightId = String((right as { id?: unknown })?.id ?? "")
        return leftId.localeCompare(rightId)
    })
}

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
    ...blogOperations,
    ...cafeOperations,
    ...communityOperations,
    ...exploreOperations,
    ...savedListOperations,
    ...reviewOperations,
    ...submissionOperations,
    {
        name: "community:events:list",
        kind: "read",
        description:
            "Lists published community events through the System action and the API",
        input: { limit: 100 },
        system: async (input, ctx) => {
            process.env.DATABASE_URL = ctx.databaseUrl
            // The System's action graph instantiates its email client at
            // import time. A missing key must not fail a read comparison.
            process.env.RESEND_API_KEY ??= "re_differential_placeholder"
            const { getEvents } = await import("@/app/api/actions/events")
            const result = await getEvents({}, 1, limitFromInput(input))
            return result.events
        },
        api: async (input, ctx) => {
            const base = ctx.apiBaseUrl ?? "http://127.0.0.1:3001"
            const response = await ctx.fetch(
                `${base}/v1/community/events?limit=${limitFromInput(input)}`,
            )
            if (!response.ok) {
                throw new Error(
                    `GET /v1/community/events returned ${response.status}`,
                )
            }
            const body = (await response.json()) as { data?: unknown }
            return body.data
        },
        // The System orders by start_date without a tie-breaker; the API
        // tie-breaks on id as the keyset contract requires. Compare the same
        // rows in a stable id order so equal start dates are not noise.
        normalize: sortEventsById,
    },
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
]
