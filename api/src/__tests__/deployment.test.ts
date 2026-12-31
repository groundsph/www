import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import micromatch from "micromatch"

const repoRoot = path.resolve(import.meta.dir, "../../..")
const manifestPath = path.join(repoRoot, "deploy", "dokploy.json")

interface DokployApplication {
    branch: string
    buildType: string
    buildPath: string
    watchPaths: string[]
    port: number
    domain: string
    healthCheck?: { path: string }
    dockerfile?: string
    dockerContextPath?: string
    zeroDowntime?: {
        order: string
        failureAction: string
        parallelism: number
    }
    scheduleJobs?: Array<{ name: string; cron: string; command: string }>
}

interface DeploymentManifest {
    project: string
    repository: string
    branch: string
    tunnel: {
        tunnel: string
        hostname: string
        service: string
        targetApplication: string
        targetPort: number
    }
    applications: Record<string, DokployApplication>
}

function readManifest(): DeploymentManifest {
    return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as DeploymentManifest
}

function shouldDeploy(application: DokployApplication, changedFiles: string[]): boolean {
    return micromatch(changedFiles, application.watchPaths).length > 0
}

describe("Dokploy deployment manifest", () => {
    test("the service-only and website-only pushes do not rebuild each other", () => {
        const manifest = readManifest()
        const web = manifest.applications["groundsph-web"]
        const api = manifest.applications["groundsph-api"]
        expect(web).toBeDefined()
        expect(api).toBeDefined()

        const apiOnlyPush = [
            "api/src/app.ts",
            "api/Dockerfile",
            "api/package.json",
        ]
        expect(shouldDeploy(web, apiOnlyPush)).toBe(false)
        expect(shouldDeploy(api, apiOnlyPush)).toBe(true)

        const websiteOnlyPush = [
            "app/page.tsx",
            "components/cafe/CafeCard.tsx",
            "public/icon.png",
        ]
        expect(shouldDeploy(web, websiteOnlyPush)).toBe(true)
        expect(shouldDeploy(api, websiteOnlyPush)).toBe(false)

        const sharedRootPush = [
            "db/schema/tables.ts",
            "drizzle/migrations/0027_add_menu_item_showcase.sql",
            "lib/auth-config.ts",
        ]
        expect(shouldDeploy(web, sharedRootPush)).toBe(true)
        expect(shouldDeploy(api, sharedRootPush)).toBe(true)
    })

    test("both applications deploy from the same repository and production branch", () => {
        const manifest = readManifest()
        expect(manifest.branch).toBe("prod")
        for (const application of Object.values(manifest.applications)) {
            expect(application.branch).toBe("prod")
        }
        expect(manifest.applications["groundsph-api"].buildPath).toBe("/")
    })

    test("the API builds from the repository-root Docker context and declares its health check", () => {
        const manifest = readManifest()
        const api = manifest.applications["groundsph-api"]
        expect(api.buildType).toBe("dockerfile")
        expect(api.dockerfile).toBe("api/Dockerfile")
        expect(api.dockerContextPath).toBe(".")
        expect(fs.existsSync(path.join(repoRoot, api.dockerfile!))).toBe(true)
        expect(api.port).toBe(3001)
        expect(api.domain).toBe("api.grounds.ph")
        expect(api.healthCheck?.path).toBe("/healthz")
        expect(api.zeroDowntime).toEqual({
            order: "start-first",
            failureAction: "rollback",
            parallelism: 1,
        })
    })

    test("migrations run as a scheduled job and never in the container start command", () => {
        const manifest = readManifest()
        const api = manifest.applications["groundsph-api"]
        const pkg = JSON.parse(
            fs.readFileSync(path.join(repoRoot, "api", "package.json"), "utf8")
        ) as { scripts: Record<string, string> }
        expect(pkg.scripts.start).not.toContain("migrate")
        const migrationJob = api.scheduleJobs?.find(
            (job) => job.command.includes("migrate")
        )
        expect(migrationJob).toBeDefined()
        expect(migrationJob!.cron.length).toBeGreaterThan(0)
        expect(migrationJob!.command).toContain("migrate")
    })

    test("the unified daily job is the single schedule entry for daily work", () => {
        const manifest = readManifest()
        const api = manifest.applications["groundsph-api"]
        const pkg = JSON.parse(
            fs.readFileSync(path.join(repoRoot, "api", "package.json"), "utf8")
        ) as { scripts: Record<string, string> }
        const dailyJobs = (api.scheduleJobs ?? []).filter((job) =>
            job.name === "daily" || job.name === "widget-snapshots"
        )
        expect(dailyJobs.length).toBe(1)
        expect(dailyJobs[0]!.name).toBe("daily")
        expect(dailyJobs[0]!.cron).toBe("0 4 * * *")
        expect(dailyJobs[0]!.command).toBe("bun run --cwd api daily")
        expect(pkg.scripts.daily).toBeDefined()
        // The individual job scripts stay callable by hand.
        expect(pkg.scripts["widgets:materialise"]).toContain("materialise")
        expect(api.scheduleJobs?.some((job) => job.command.includes("migrate"))).toBe(true)
    })

    test("the tunnel route for the public hostname targets the API application", () => {
        const manifest = readManifest()
        const api = manifest.applications["groundsph-api"]
        expect(manifest.tunnel.tunnel).toBe("ranio-s1")
        expect(manifest.tunnel.hostname).toBe(api.domain)
        expect(manifest.tunnel.service).toBe("http://localhost:80")
        expect(manifest.tunnel.targetApplication).toBe("groundsph-api")
        expect(manifest.tunnel.targetPort).toBe(api.port)
    })
    test("the API image and watch paths include every shared root module the API imports", () => {
        const manifest = readManifest()
        const api = manifest.applications["groundsph-api"]
        const dockerfile = fs.readFileSync(
            path.join(repoRoot, "api", "Dockerfile"),
            "utf8",
        )
        const sharedFiles = [
            "utils/allergens.ts",
            "utils/auth/profile-provisioning.ts",
            "utils/auth/visitor-address.ts",
            "utils/owner/owner-editable-fields.ts",
            "utils/payment-methods.ts",
            "utils/types/blog-blocks.ts",
            "utils/storage/types.ts",
            "utils/storage/helpers.ts",
            "utils/storage/factory.ts",
            "utils/storage/providers/cloudflare-r2.ts",
            "utils/leaderboard.ts",
            "utils/filters.ts",
            "utils/canonical-city.ts",
            "utils/ph-regions.ts",
            "utils/date/leaderboard-months.ts",
        ]
        for (const file of sharedFiles) {
            expect(dockerfile).toContain(`COPY ${file} ./${file}`)
        }
        expect(shouldDeploy(api, ["utils/allergens.ts"])).toBe(true)
    })

})
