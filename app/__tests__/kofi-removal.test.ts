import { describe, expect, it } from "bun:test"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const root = process.cwd()
const KOFI_ROUTE = "app/api/webhooks/kofi/route.ts"
const KOFI_MODULE = "utils/kofi.ts"

function sourceFiles(dir: string): string[] {
    const out: string[] = []
    for (const entry of readdirSync(dir)) {
        if (entry === "node_modules" || entry === ".git" || entry === "__tests__") {
            continue
        }
        const path = join(dir, entry)
        const stats = statSync(path)
        if (stats.isDirectory()) {
            out.push(...sourceFiles(path))
        } else if (
            /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry) &&
            !/\.test\./.test(entry)
        ) {
            out.push(path)
        }
    }
    return out
}

describe("System Ko-fi removal", () => {
    it("no longer serves POST or GET at /api/webhooks/kofi (404: route module absent)", async () => {
        expect(existsSync(join(root, KOFI_ROUTE))).toBe(false)

        let routeModuleLoaded = false
        try {
            await import(join(root, KOFI_ROUTE))
            routeModuleLoaded = true
        } catch {
            routeModuleLoaded = false
        }
        expect(routeModuleLoaded).toBe(false)
    })

    it("no longer carries the Ko-fi utility module", () => {
        expect(existsSync(join(root, KOFI_MODULE))).toBe(false)
    })

    it("no System source imports or references the Ko-fi module", () => {
        const offenders: string[] = []
        for (const dir of ["app", "components", "utils", "lib", "hooks"]) {
            const absolute = join(root, dir)
            if (!existsSync(absolute)) continue
            for (const file of sourceFiles(absolute)) {
                const source = readFileSync(file, "utf-8")
                if (
                    /(?:@\/utils\/kofi|utils\/kofi|["']\.\.?\/[^"']*kofi)["']/.test(
                        source
                    ) ||
                    /from\s+["']@\/utils\/kofi["']/.test(source)
                ) {
                    offenders.push(relative(root, file))
                }
            }
        }
        expect(offenders).toEqual([])
    })

    it("no System source reads KOFI_WEBHOOK_VERIFICATION_TOKEN", () => {
        const offenders: string[] = []
        for (const dir of ["app", "components", "utils", "lib", "hooks"]) {
            const absolute = join(root, dir)
            if (!existsSync(absolute)) continue
            for (const file of sourceFiles(absolute)) {
                const source = readFileSync(file, "utf-8")
                if (source.includes("KOFI_WEBHOOK_VERIFICATION_TOKEN")) {
                    offenders.push(relative(root, file))
                }
            }
        }
        expect(offenders).toEqual([])
    })
})
