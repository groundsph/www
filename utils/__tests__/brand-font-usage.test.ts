import { describe, it, expect } from "bun:test"
import { readdirSync, readFileSync } from "fs"
import { join } from "path"

/**
 * DM Sans is the only brand typeface (docs/brand-guidelines.md §4.1). The
 * `--font-serif` token is intentionally commented out in app/globals.css, so a
 * stray `font-serif` class silently falls back to the browser serif stack —
 * exactly the drift this guard prevents.
 */
const SOURCE_DIRS = ["app", "components", "emails", "utils"]

const FORBIDDEN = [
    { label: "font-serif utility", pattern: /font-serif/ },
    { label: "Playfair Display canvas font", pattern: /Playfair Display/ },
]

function sourceFiles(): string[] {
    const files: string[] = []

    function findFiles(dir: string) {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.name === "node_modules" || entry.name === "__tests__") {
                continue
            }
            const fullPath = join(dir, entry.name)
            if (entry.isDirectory()) {
                findFiles(fullPath)
            } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
                files.push(fullPath)
            }
        }
    }

    for (const dir of SOURCE_DIRS) {
        findFiles(join(process.cwd(), dir))
    }

    return files
}

describe("brand font usage", () => {
    it("uses DM Sans everywhere, with no serif fallbacks", () => {
        const violations: string[] = []

        for (const file of sourceFiles()) {
            const content = readFileSync(file, "utf-8")
            const lines = content.split("\n")

            for (const { label, pattern } of FORBIDDEN) {
                lines.forEach((line, index) => {
                    if (pattern.test(line)) {
                        const relative = file.replace(`${process.cwd()}/`, "")
                        violations.push(`${relative}:${index + 1} — ${label}`)
                    }
                })
            }
        }

        if (violations.length > 0) {
            console.error("\nSerif font usage found (site is DM Sans only):")
            violations.forEach((violation) => console.error(`  - ${violation}`))
        }

        expect(violations.length).toBe(0)
    })
})
