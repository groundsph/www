import { diffValues, formatValue } from "./compare"
import type { RestoredCopyEvidence } from "./target"
import type {
    DifferentialContext,
    DifferentialOperation,
    DifferentialTarget,
    OperationOutcome,
    ReadOperation,
    WriteOperation,
} from "./types"

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message
    return String(error)
}

async function resolveInput(operation: DifferentialOperation): Promise<unknown> {
    const input = operation.input
    if (typeof input === "function") {
        return await (input as () => unknown | Promise<unknown>)()
    }
    return input
}

export async function runReadOperation(
    operation: ReadOperation,
    ctx: DifferentialContext,
): Promise<OperationOutcome> {
    const startedAt = performance.now()
    try {
        const input = await resolveInput(operation)
        const systemRaw = await operation.system(input, ctx)
        const apiRaw = await operation.api(input, ctx)
        const systemValue = operation.normalize
            ? operation.normalize(systemRaw)
            : systemRaw
        const apiValue = operation.normalize ? operation.normalize(apiRaw) : apiRaw
        const differences = diffValues(systemValue, apiValue)
        return {
            name: operation.name,
            kind: "read",
            status: differences.length === 0 ? "pass" : "fail",
            durationMs: performance.now() - startedAt,
            differences,
            systemResult: systemValue,
            apiResult: apiValue,
        }
    } catch (error) {
        return {
            name: operation.name,
            kind: "read",
            status: "error",
            durationMs: performance.now() - startedAt,
            differences: [],
            error: errorMessage(error),
        }
    }
}

export async function runWriteOperation(
    operation: WriteOperation,
    ctx: DifferentialContext,
): Promise<OperationOutcome> {
    const startedAt = performance.now()
    let outcome: OperationOutcome
    try {
        const input = await resolveInput(operation)

        await operation.reset(ctx)
        const systemResult = await operation.system(input, ctx)
        const systemRawState = await operation.readStoredState(input, ctx)

        await operation.reset(ctx)
        const apiResult = await operation.api(input, ctx)
        const apiRawState = await operation.readStoredState(input, ctx)

        const systemState = operation.normalizeStoredState
            ? operation.normalizeStoredState(systemRawState)
            : systemRawState
        const apiState = operation.normalizeStoredState
            ? operation.normalizeStoredState(apiRawState)
            : apiRawState
        const differences = diffValues(systemState, apiState)
        outcome = {
            name: operation.name,
            kind: "write",
            status: differences.length === 0 ? "pass" : "fail",
            durationMs: performance.now() - startedAt,
            differences,
            systemResult,
            apiResult,
            systemStoredState: systemState,
            apiStoredState: apiState,
        }
    } catch (error) {
        outcome = {
            name: operation.name,
            kind: "write",
            status: "error",
            durationMs: performance.now() - startedAt,
            differences: [],
            error: errorMessage(error),
        }
    }

    try {
        await operation.reset(ctx)
    } catch (error) {
        const detail = `reset after run failed: ${errorMessage(error)}`
        outcome = {
            ...outcome,
            status: "error",
            error: outcome.error ? `${outcome.error}; ${detail}` : detail,
        }
    }
    return outcome
}

export interface RunDifferentialOptions {
    invocation: string
    target: DifferentialTarget
    restoredCopy?: RestoredCopyEvidence
    context: DifferentialContext
    operations: DifferentialOperation[]
}

export interface DifferentialRun {
    ok: boolean
    invocation: string
    startedAt: string
    durationMs: number
    operationCount: number
    operations: OperationOutcome[]
    target: DifferentialTarget
    restoredCopy?: RestoredCopyEvidence
}

export async function runDifferential(
    options: RunDifferentialOptions,
): Promise<DifferentialRun> {
    const startedAt = new Date()
    const startedMs = performance.now()
    const outcomes: OperationOutcome[] = []
    for (const operation of options.operations) {
        if (operation.kind === "read") {
            outcomes.push(await runReadOperation(operation, options.context))
        } else {
            outcomes.push(await runWriteOperation(operation, options.context))
        }
    }
    return {
        ok: outcomes.every((outcome) => outcome.status === "pass"),
        invocation: options.invocation,
        startedAt: startedAt.toISOString(),
        durationMs: performance.now() - startedMs,
        operationCount: outcomes.length,
        operations: outcomes,
        target: options.target,
        restoredCopy: options.restoredCopy,
    }
}

function reportPath(path: string): string {
    return path.startsWith("$") ? path : `$.${path}`
}

export function formatDifferentialReport(run: DifferentialRun): string {
    const targetLabel = run.target.host
        ? `${run.target.host}/${run.target.database}`
        : run.target.database
    const lines = [
        `# Differential harness run — ${run.startedAt}`,
        "",
        `- Result: **${run.ok ? "PASS" : "FAIL"}**`,
        `- Invocation: \`${run.invocation}\``,
        `- Target: \`${targetLabel}\` (${run.target.serverVersion})`,
        `- Operations: ${run.operationCount} (${run.durationMs.toFixed(1)} ms)`,
    ]

    if (run.restoredCopy) {
        const evidence = run.restoredCopy
        lines.push(
            `- Restored copy manifest: \`${evidence.manifestPath}\``,
            `- Logical backup of production: \`${evidence.manifest.backup.fileName}\``,
            `- Backup SHA-256: \`${evidence.manifest.backup.sha256}\``,
            `- Verification: ${Object.keys(evidence.rowCounts).length} tables (${evidence.totalRows} rows), ${evidence.catalog.triggers.length} triggers, ${evidence.catalog.functions.length} functions, ${evidence.migrationHistory.rows} migration history rows — matches the backup manifest`,
        )
    }

    lines.push("", "## Operations", "")
    if (run.operations.length === 0) {
        lines.push("No operations registered.", "")
    }
    for (const outcome of run.operations) {
        const label =
            outcome.status === "pass"
                ? "PASS"
                : outcome.status === "fail"
                  ? "FAIL"
                  : "ERROR"
        lines.push(`### ${outcome.name} (${outcome.kind}) — ${label}`, "")
        if (outcome.error) {
            lines.push(`- Error: ${outcome.error}`, "")
        }
        for (const difference of outcome.differences) {
            lines.push(
                `- \`${reportPath(difference.path)}\`: system \`${difference.systemFormatted}\` vs api \`${difference.apiFormatted}\``,
            )
        }
        if (outcome.differences.length > 0) lines.push("")
        if (outcome.status === "pass") {
            const value =
                outcome.kind === "write"
                    ? outcome.systemStoredState
                    : outcome.systemResult
            lines.push(
                `- Equivalent ${outcome.kind === "write" ? "stored state" : "result"}: \`${formatValue(value)}\``,
                "",
            )
        }
    }
    return lines.join("\n")
}
