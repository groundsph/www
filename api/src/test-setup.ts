import { setDefaultTimeout } from "bun:test"

// The suite runs against a database across the network, where one test makes
// dozens of round trips and Bun's 5 s default fails on latency alone.
setDefaultTimeout(30_000)
