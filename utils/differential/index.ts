export { diffValues, canonicalize, formatValue } from "./compare"
export {
    formatDifferentialReport,
    runDifferential,
    runReadOperation,
    runWriteOperation,
    type DifferentialRun,
    type RunDifferentialOptions,
} from "./harness"
export {
    assertRehearsalDatabaseUrl,
    verifyRestoredCopy,
    type RestoredCopyEvidence,
    type VerifyRestoredCopyOptions,
} from "./target"
export type {
    Difference,
    DifferentialContext,
    DifferentialOperation,
    DifferentialTarget,
    OperationOutcome,
    ReadOperation,
    WriteOperation,
} from "./types"
