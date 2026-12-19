import type { DifferentialOperation } from "@/utils/differential"
import { blogOperations } from "./blog"
import { communityOperations } from "./community-operations"
import { exploreOperations } from "./explore"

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
    ...communityOperations,
    ...exploreOperations,
]
