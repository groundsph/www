import { describe, it, expect } from "bun:test"
import { existsSync, readdirSync, readFileSync, statSync } from "fs"
import { join, relative } from "path"

const root = process.cwd()

const batchFiles = [
    "utils/storage/actions.ts",
    "utils/badges/badge-logic.ts",
    "utils/ai/tools/blog-search.ts",
    "utils/ai/tools/cafe-reviews.ts",
    "utils/ai/grounds-info.ts",
    "utils/moderation/region-access.ts",
    "utils/menu/trusted-menu-write.ts",
]

function sourceFiles(dir: string): string[] {
    const out: string[] = []
    for (const entry of readdirSync(dir)) {
        if (entry === "node_modules" || entry === ".git" || entry === "__tests__") continue
        const path = join(dir, entry)
        const stats = statSync(path)
        if (stats.isDirectory()) {
            out.push(...sourceFiles(path))
        } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry) && !/\.test\./.test(entry)) {
            out.push(path)
        }
    }
    return out
}

describe("utils identity cutover", () => {
    it("no file in this batch references the profile table", () => {
        for (const file of batchFiles) {
            const source = readFileSync(join(root, file), "utf-8")
            expect(source).not.toMatch(/\bprofiles\b/)
        }
    })

    it("the reconciler and its test no longer exist, and nothing calls them", () => {
        expect(existsSync(join(root, "utils/auth/staff-role.ts"))).toBe(false)
        expect(existsSync(join(root, "utils/auth/__tests__/staff-role.test.ts"))).toBe(false)

        const offenders: string[] = []
        for (const dir of ["app", "utils", "lib", "components", "hooks", "scripts", "api/src"]) {
            const absolute = join(root, dir)
            if (!existsSync(absolute)) continue
            for (const file of sourceFiles(absolute)) {
                const source = readFileSync(file, "utf-8")
                if (source.includes("getStaffRole") || source.includes("utils/auth/staff-role")) {
                    offenders.push(relative(root, file))
                }
            }
        }

        expect(offenders).toEqual([])
    })
})
