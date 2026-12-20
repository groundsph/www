import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { createApp } from "../app"
import {
    buildOpenApiDocument,
    diffOpenApiDocuments,
    formatSpecDiffChanges,
    serializeOpenApiDocument,
    type OpenApiDocument,
} from "./index"

const defaultOutput = path.resolve(import.meta.dir, "../../openapi.json")

function printUsage(): void {
    console.error(
        [
            "Usage:",
            "  bun src/openapi/cli.ts generate [--check] [--output <path>]",
            "  bun src/openapi/cli.ts diff <before.json> <after.json>",
        ].join("\n"),
    )
}

async function generate(args: readonly string[]): Promise<number> {
    let check = false
    let output = defaultOutput
    for (let index = 0; index < args.length; index += 1) {
        const arg = args[index]
        if (arg === "--check") {
            check = true
        } else if (arg === "--output") {
            const next = args[index + 1]
            if (!next) {
                console.error("--output requires a path")
                return 2
            }
            output = path.resolve(next)
            index += 1
        } else if (arg === "--") {
            continue
        } else {
            console.error(`Unknown option: ${arg}`)
            printUsage()
            return 2
        }
    }

    const document = buildOpenApiDocument(createApp())
    const generated = serializeOpenApiDocument(document)

    if (check) {
        let committed: string
        try {
            committed = await readFile(output, "utf8")
        } catch {
            console.error(
                `OpenAPI document is missing at ${output}. Run \`bun run openapi:generate\` and commit it.`,
            )
            return 1
        }
        if (committed !== generated) {
            console.error(
                `OpenAPI document at ${output} is out of date. Run \`bun run openapi:generate\` and commit it.`,
            )
            return 1
        }
        console.log("OpenAPI document is current.")
        return 0
    }

    await writeFile(output, generated, "utf8")
    console.log(`Wrote OpenAPI ${document.openapi} document to ${output}`)
    return 0
}

async function readDocument(filePath: string): Promise<OpenApiDocument> {
    const raw = await readFile(path.resolve(filePath), "utf8")
    return JSON.parse(raw) as OpenApiDocument
}

async function diff(args: readonly string[]): Promise<number> {
    const [beforePath, afterPath] = args.filter((arg) => arg !== "--")
    if (!beforePath || !afterPath) {
        printUsage()
        return 2
    }
    const before = await readDocument(beforePath)
    const after = await readDocument(afterPath)
    const changes = diffOpenApiDocuments(before, after)
    if (changes.length > 0) {
        console.error("Breaking OpenAPI changes detected:")
        console.error(formatSpecDiffChanges(changes))
        return 1
    }
    console.log("No breaking OpenAPI changes.")
    return 0
}

async function main(): Promise<number> {
    const [command, ...args] = process.argv.slice(2)
    switch (command) {
        case "generate":
            return generate(args)
        case "diff":
            return diff(args)
        default:
            printUsage()
            return 2
    }
}

const code = await main()
if (code !== 0) process.exit(code)
