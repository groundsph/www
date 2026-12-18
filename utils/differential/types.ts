export interface DifferentialContext {
    databaseUrl: string
    apiBaseUrl?: string
    systemBaseUrl?: string
    fetch: typeof fetch
    query: <T = Record<string, unknown>>(
        sql: string,
        params?: unknown[],
    ) => Promise<T[]>
}

interface BaseOperation {
    name: string
    description?: string
    input: unknown
}

export interface ReadOperation extends BaseOperation {
    kind: "read"
    system: (input: unknown, ctx: DifferentialContext) => unknown | Promise<unknown>
    api: (input: unknown, ctx: DifferentialContext) => unknown | Promise<unknown>
    normalize?: (value: unknown) => unknown
}

export interface WriteOperation extends BaseOperation {
    kind: "write"
    reset: (ctx: DifferentialContext) => unknown | Promise<unknown>
    system: (input: unknown, ctx: DifferentialContext) => unknown | Promise<unknown>
    api: (input: unknown, ctx: DifferentialContext) => unknown | Promise<unknown>
    readStoredState: (
        input: unknown,
        ctx: DifferentialContext,
    ) => unknown | Promise<unknown>
    normalizeStoredState?: (value: unknown) => unknown
}

export type DifferentialOperation = ReadOperation | WriteOperation

export interface Difference {
    path: string
    system: unknown
    api: unknown
    systemFormatted: string
    apiFormatted: string
}

export interface OperationOutcome {
    name: string
    kind: "read" | "write"
    status: "pass" | "fail" | "error"
    durationMs: number
    differences: Difference[]
    error?: string
    systemResult?: unknown
    apiResult?: unknown
    systemStoredState?: unknown
    apiStoredState?: unknown
}

export interface DifferentialTarget {
    database: string
    serverVersion: string
    host?: string
}
