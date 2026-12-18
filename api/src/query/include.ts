import { t } from "elysia"
import { failValidation } from "./validation"

export function parseInclude<const T extends string>(
    raw: string | null | undefined,
    allowed: readonly T[],
): T[] {
    if (raw === undefined || raw === null) return []
    if (typeof raw !== "string") {
        failValidation("include", "Include must be a comma-separated string.")
    }
    if (raw.trim() === "") return []

    const tokens = raw.split(",").map((token) => token.trim())
    if (tokens.some((token) => token.length === 0)) {
        failValidation("include", "Include contains an empty token.")
    }
    const allowedSet = new Set<string>(allowed)
    const unknown = tokens.filter((token) => !allowedSet.has(token))
    if (unknown.length > 0) {
        failValidation(
            "include",
            `Unsupported include: ${unknown.join(", ")}. Allowed: ${allowed.join(", ")}.`,
        )
    }
    return [...new Set(tokens)] as T[]
}

export function defineIncludes<const T extends readonly string[]>(allowed: T) {
    return Object.freeze({
        allowed,
        parse: (raw: string | null | undefined): T[number][] => parseInclude(raw, allowed),
        querySchema: t.Optional(
            t.String({
                description: `Comma-separated related data to include: ${allowed.join(", ")}.`,
            }),
        ),
    })
}

export type IncludeLoaders<TId> = Record<string, (id: TId) => Promise<unknown> | unknown>

export interface DetailResponse<TData> {
    readonly data: TData
    readonly included?: Record<string, unknown>
}

export async function detailWithIncludes<
    TData,
    TId,
    TLoaders extends IncludeLoaders<TId>,
>(
    data: TData,
    tokens: readonly Extract<keyof TLoaders, string>[],
    id: TId,
    loaders: TLoaders,
): Promise<DetailResponse<TData>> {
    if (tokens.length === 0) return { data }

    const entries = await Promise.all(
        tokens.map(async (token) => {
            const loader = loaders[token]
            if (typeof loader !== "function") {
                throw new Error(`Missing include loader for ${String(token)}`)
            }
            return [token, await loader(id)] as const
        }),
    )

    const included: Record<string, unknown> = {}
    for (const [token, value] of entries) {
        included[token] = value
    }
    return { data, included }
}
