import { describe, expect, it } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { config } from "dotenv"
import { is } from "drizzle-orm"
import { getTableConfig, PgTable } from "drizzle-orm/pg-core"
import { Client } from "pg"
import * as schema from "@/db/schema"
import {
    buildRepointStatements,
    foreignKeyActionFromCode,
    foreignKeyKey,
    readForeignKeysReferencing,
    repointedConstraintName,
    type ForeignKeyAction,
    type ForeignKeyConstraint,
} from "@/utils/database/foreign-key-repoint"

config({ path: path.join(process.cwd(), ".env.local"), quiet: true })

const rehearsalUrl = process.env.REHEARSAL_DATABASE_URL

interface ForeignKeySnapshot {
    table: string
    column: string
    referencedTable: string
    referencedColumn: string
    onDelete: ForeignKeyAction
    onUpdate: ForeignKeyAction
}

interface ForeignKeyFixture {
    capturedFrom: string
    capturedAt: string
    profilesReferences: ForeignKeySnapshot[]
    userReferencesBefore: ForeignKeySnapshot[]
}

function loadFixture(): ForeignKeyFixture {
    const fixturePath = path.join(
        import.meta.dir,
        "fixtures",
        "foreign-keys-before-repoint.json"
    )
    return JSON.parse(fs.readFileSync(fixturePath, "utf8")) as ForeignKeyFixture
}

function snapshotKey(snapshot: Pick<ForeignKeySnapshot, "table" | "column">): string {
    return `${snapshot.table}.${snapshot.column}`
}

function collectSchemaForeignKeys() {
    const found: Array<{
        table: string
        column: string
        referencedTable: string
        referencedColumn: string
        onDelete: ForeignKeyAction
        onUpdate: ForeignKeyAction
    }> = []
    for (const value of Object.values(schema)) {
        if (!is(value, PgTable)) continue
        const table = getTableConfig(value)
        for (const foreignKey of table.foreignKeys) {
            const reference = foreignKey.reference()
            const target = getTableConfig(reference.foreignTable)
            const onDelete = (
                typeof foreignKey.onDelete === "string"
                    ? foreignKey.onDelete
                    : "no action"
            ).toUpperCase() as ForeignKeyAction
            const onUpdate = (
                typeof foreignKey.onUpdate === "string"
                    ? foreignKey.onUpdate
                    : "no action"
            ).toUpperCase() as ForeignKeyAction
            found.push({
                table: table.name,
                column: reference.columns[0]!.name,
                referencedTable: target.name,
                referencedColumn: reference.foreignColumns[0]!.name,
                onDelete,
                onUpdate,
            })
        }
    }
    return found
}

describe("foreign key repoint planning", () => {
    it("maps the PostgreSQL foreign key action codes", () => {
        expect(foreignKeyActionFromCode("a")).toBe("NO ACTION")
        expect(foreignKeyActionFromCode("r")).toBe("RESTRICT")
        expect(foreignKeyActionFromCode("c")).toBe("CASCADE")
        expect(foreignKeyActionFromCode("n")).toBe("SET NULL")
        expect(foreignKeyActionFromCode("d")).toBe("SET DEFAULT")
    })

    it("names the repointed constraint for its new target", () => {
        const foreignKey: ForeignKeyConstraint = {
            name: "collections_user_id_profiles_id_fk",
            table: "collections",
            column: "user_id",
            referencedTable: "profiles",
            referencedColumn: "id",
            onDelete: "CASCADE",
            onUpdate: "NO ACTION",
        }

        expect(repointedConstraintName(foreignKey, "user")).toBe(
            "collections_user_id_user_id_fk"
        )
    })

    it("drops the old constraint and recreates it against user with the same action", () => {
        const cascade: ForeignKeyConstraint = {
            name: "cafe_visits_user_id_profiles_id_fk",
            table: "cafe_visits",
            column: "user_id",
            referencedTable: "profiles",
            referencedColumn: "id",
            onDelete: "CASCADE",
            onUpdate: "NO ACTION",
        }
        const setNull: ForeignKeyConstraint = {
            name: "cafes_contributor_id_profiles_id_fk",
            table: "cafes",
            column: "contributor_id",
            referencedTable: "profiles",
            referencedColumn: "id",
            onDelete: "SET NULL",
            onUpdate: "NO ACTION",
        }

        const statements = buildRepointStatements([cascade, setNull], "user")

        expect(statements).toContain(
            'alter table "public"."cafe_visits" drop constraint "cafe_visits_user_id_profiles_id_fk"'
        )
        expect(statements).toContain(
            'alter table "public"."cafe_visits" add constraint "cafe_visits_user_id_user_id_fk" foreign key ("user_id") references "public"."user" ("id") on delete CASCADE on update NO ACTION'
        )
        expect(statements).toContain(
            'alter table "public"."cafes" add constraint "cafes_contributor_id_user_id_fk" foreign key ("contributor_id") references "public"."user" ("id") on delete SET NULL on update NO ACTION'
        )
    })

    it("uses table.column to identify a constraint", () => {
        expect(
            foreignKeyKey({
                table: "collections",
                column: "user_id",
            })
        ).toBe("collections.user_id")
    })
})

describe("Drizzle schema foreign keys", () => {
    const schemaForeignKeys = collectSchemaForeignKeys()
    const fixture = loadFixture()

    it("declares no foreign key pointing at profiles", () => {
        const toProfiles = schemaForeignKeys
            .filter((foreignKey) => foreignKey.referencedTable === "profiles")
            .map((foreignKey) => foreignKeyKey(foreignKey))

        expect(toProfiles).toEqual([])
    })

    it("declares every constraint the live catalogue reported before the repoint, now against user", () => {
        const expected = fixture.profilesReferences
            .map((foreignKey) => ({
                key: snapshotKey(foreignKey),
                onDelete: foreignKey.onDelete,
                onUpdate: foreignKey.onUpdate,
            }))
            .sort((left, right) => left.key.localeCompare(right.key))
        const actual = schemaForeignKeys
            .filter(
                (foreignKey) =>
                    foreignKey.referencedTable === "user" &&
                    foreignKey.referencedColumn === "id"
            )
            .map((foreignKey) => ({
                key: snapshotKey(foreignKey),
                onDelete: foreignKey.onDelete,
                onUpdate: foreignKey.onUpdate,
            }))
            .sort((left, right) => left.key.localeCompare(right.key))

        for (const expectedKey of expected) {
            expect(actual).toContainEqual(expectedKey)
        }
    })
})

describe("foreign key fixture", () => {
    const fixture = loadFixture()

    it("contains unique table and column pairs and recognises every action", () => {
        const keys = fixture.profilesReferences.map(snapshotKey)
        expect(new Set(keys).size).toBe(keys.length)
        expect(keys.length).toBeGreaterThan(0)
        for (const foreignKey of fixture.profilesReferences) {
            expect(foreignKey.referencedTable).toBe("profiles")
            expect(foreignKey.referencedColumn).toBe("id")
            expect([
                "NO ACTION",
                "RESTRICT",
                "CASCADE",
                "SET NULL",
                "SET DEFAULT",
            ]).toContain(foreignKey.onDelete)
            expect([
                "NO ACTION",
                "RESTRICT",
                "CASCADE",
                "SET NULL",
                "SET DEFAULT",
            ]).toContain(foreignKey.onUpdate)
        }
    })
})

if (rehearsalUrl) {
    describe("repointed foreign keys on the rehearsal database", () => {
        it("finds no foreign key still referencing the profiles table", async () => {
            const client = new Client({ connectionString: rehearsalUrl })
            await client.connect()
            try {
                const remaining = await readForeignKeysReferencing(
                    client,
                    "profiles"
                )
                expect(remaining.map(foreignKeyKey)).toEqual([])
            } finally {
                await client.end()
            }
        })

        it("repoints exactly the constraints the live catalogue reported before the change", async () => {
            const fixture = loadFixture()
            const client = new Client({ connectionString: rehearsalUrl })
            await client.connect()
            try {
                const afterUser = await readForeignKeysReferencing(client, "user")
                const expected = Array.from(
                    new Set([
                        ...fixture.profilesReferences.map(snapshotKey),
                        ...fixture.userReferencesBefore.map(snapshotKey),
                    ])
                ).sort()
                const actual = afterUser.map(foreignKeyKey).sort()

                expect(actual).toEqual(expected)
                for (const before of fixture.profilesReferences) {
                    const match = afterUser.find(
                        (foreignKey) =>
                            foreignKeyKey(foreignKey) === snapshotKey(before)
                    )
                    expect(match).toBeDefined()
                    expect(match!.referencedTable).toBe("user")
                    expect(match!.referencedColumn).toBe("id")
                }
            } finally {
                await client.end()
            }
        })

        it("keeps cascade and set-null behaviour unchanged for every repointed constraint", async () => {
            const fixture = loadFixture()
            const beforeActions = new Set(
                fixture.profilesReferences.map((foreignKey) => foreignKey.onDelete)
            )
            expect(beforeActions.has("CASCADE")).toBe(true)
            expect(beforeActions.has("SET NULL")).toBe(true)

            const client = new Client({ connectionString: rehearsalUrl })
            await client.connect()
            try {
                const afterUser = await readForeignKeysReferencing(client, "user")
                for (const before of fixture.profilesReferences) {
                    const match = afterUser.find(
                        (foreignKey) =>
                            foreignKeyKey(foreignKey) === snapshotKey(before)
                    )
                    expect(match).toBeDefined()
                    expect(match!.onDelete).toBe(before.onDelete)
                    expect(match!.onUpdate).toBe(before.onUpdate)
                }
            } finally {
                await client.end()
            }
        })
    })
}
