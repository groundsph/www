import { describe, it, expect } from "bun:test"
import { readdirSync, readFileSync } from "fs"
import { join } from "path"

/**
 * The brand name is written **GroundsPH** — one word, capital G, capital PH
 * (docs/brand-guidelines.md §1.1). The only dotted form allowed is the
 * lowercase domain `grounds.ph`. This guard keeps a stray "Grounds.",
 * "Grounds.PH" or bare "Grounds" from creeping back into user-facing copy.
 */
const SOURCE_DIRS = ["app", "components", "emails", "utils"]

/** Legacy scratch folder, scheduled for deletion (brand-guidelines §12 gap 2). */
const SKIPPED_DIRS = ["components/temp"]

const FORBIDDEN = [
    { label: "Grounds. (dotted brand, not the grounds.ph domain)", pattern: /Grounds\.(?!ph)/ },
    { label: "Grounds PH (spaced brand)", pattern: /Grounds PH/ },
    { label: "GroundsPh (wrong casing)", pattern: /GroundsPh\b/ },
    { label: "groundsph (lowercase brand)", pattern: /\bgroundsph\b/ },
    { label: "bare Grounds (write GroundsPH)", pattern: /\bGrounds\b/ },
]

/**
 * The few places the bare word legitimately survives:
 * - the two-tone UI lockup renders `Grounds<span>PH</span>` (the reference form)
 * - "Grounds Supporter" is the badge's stored name, looked up by name in the
 *   database (kofi webhook + daily subscription cron), so it cannot be renamed
 *   in code alone
 * - real-world names and outbound User-Agent strings are not brand copy
 */
const ALLOWED_LINES = [
    /Grounds<span/,
    /Grounds Supporter/,
    /The High Grounds Cafe/,
    /Grounds-CafeApp/,
    /Grounds Coffee App/,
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

    return files.filter((file) =>
        !SKIPPED_DIRS.some((skipped) =>
            file.includes(`${join(process.cwd(), skipped)}`),
        ),
    )
}

function isComment(line: string): boolean {
    const trimmed = line.trim()
    return trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")
}

describe("brand naming", () => {
    it("writes the brand as GroundsPH, never a dotted or spaced variant", () => {
        const violations: string[] = []

        for (const file of sourceFiles()) {
            const content = readFileSync(file, "utf-8")
            const lines = content.split("\n")

            for (const { label, pattern } of FORBIDDEN) {
                lines.forEach((line, index) => {
                    if (isComment(line)) return
                    if (ALLOWED_LINES.some((allowed) => allowed.test(line))) return
                    if (pattern.test(line)) {
                        const relative = file.replace(`${process.cwd()}/`, "")
                        violations.push(
                            `${relative}:${index + 1} — ${label}: ${line.trim().slice(0, 80)}`,
                        )
                    }
                })
            }
        }

        if (violations.length > 0) {
            console.error("\nNon-GroundsPH brand spelling found:")
            violations.forEach((violation) => console.error(`  - ${violation}`))
        }

        expect(violations.length).toBe(0)
    })

    it("keeps the landing hero lockup free of a period", () => {
        const hero = readFileSync(
            join(process.cwd(), "components/landing/LandingHero.tsx"),
            "utf-8",
        )

        // GROUNDS and PH are stacked in the lockup; no full stop after GROUNDS.
        expect(hero).not.toMatch(/GROUNDS[\s\S]{0,80}>\s*\.\s*</)
    })
})
