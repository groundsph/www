import { describe, expect, it } from "bun:test"
import { existsSync, readFileSync } from "fs"
import { join } from "path"
import { getTableColumns } from "drizzle-orm"
import {
    entitlementSourceEnum,
    supporterSubscriptions,
    webhookEvents,
} from "@/db/schema"

describe("supporter ledger schema", () => {
    it("exposes the provider-neutral columns on supporter_subscriptions", () => {
        const columns = getTableColumns(supporterSubscriptions)
        expect(Object.keys(columns)).toEqual(
            expect.arrayContaining([
                "provider",
                "externalTransactionId",
                "periodEndAt",
                "supporterExpiresAt",
                "isLifetime",
                "revokedAt",
            ])
        )
        expect(columns.provider.notNull).toBe(true)
        expect(columns.provider.hasDefault).toBe(true)
        expect(columns.kofiTransactionId.notNull).toBe(false)
        expect(columns.isLifetime.notNull).toBe(true)
        expect(columns.isLifetime.hasDefault).toBe(true)
    })

    it("exposes the webhook event ledger table keyed on event id", () => {
        const columns = getTableColumns(webhookEvents)
        expect(Object.keys(columns)).toEqual(
            expect.arrayContaining([
                "eventId",
                "type",
                "liveMode",
                "attempt",
                "receivedAt",
            ])
        )
        expect(columns.eventId.primary).toBe(true)
    })

    it("accepts buymeacoffee alongside historical entitlement sources", () => {
        expect(entitlementSourceEnum.enumValues).toEqual(
            expect.arrayContaining(["kofi", "buymeacoffee"])
        )
    })

    it("registers the supporter ledger migration in the journal", () => {
        const migrationsDir = join(process.cwd(), "drizzle", "migrations")
        const journal = JSON.parse(
            readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf-8")
        ) as { entries: Array<{ tag: string }> }
        const entry = journal.entries.find((candidate) =>
            candidate.tag.startsWith("0048_")
        )
        expect(entry).toBeDefined()
        expect(existsSync(join(migrationsDir, `${entry!.tag}.sql`))).toBe(true)
    })
})
