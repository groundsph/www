import type { DifferentialOperation } from "./types"

export const SELF_CHECK_PROBE_TABLE = "differential_selfcheck_probe"

export function selfCheckOperations(): DifferentialOperation[] {
    return [
        {
            name: "self-check:read-cafe-count",
            kind: "read",
            description:
                "Counts public cafes through two query implementations on the restored copy",
            input: {},
            system: async (_input, ctx) => {
                const rows = await ctx.query<{ count: number | string }>(
                    `select count(*)::int as count from cafes where is_published = true and is_active = true and is_test = false`,
                )
                return { count: Number(rows[0]?.count ?? 0) }
            },
            api: async (_input, ctx) => {
                const rows = await ctx.query<{ count: number | string }>(
                    `select count(*)::int as count from cafes where not is_test and is_active and is_published`,
                )
                return { count: Number(rows[0]?.count ?? 0) }
            },
        },
        {
            name: "self-check:write-probe",
            kind: "write",
            description:
                "Writes one probe row through each implementation and compares the stored state",
            input: { id: "probe-1", value: "stored" },
            reset: async (ctx) => {
                await ctx.query(`delete from ${SELF_CHECK_PROBE_TABLE}`)
            },
            system: async (input, ctx) => {
                const value = input as { id: string; value: string }
                await ctx.query(
                    `insert into ${SELF_CHECK_PROBE_TABLE} (id, value) values ($1, $2)`,
                    [value.id, value.value],
                )
                return { stored: true }
            },
            api: async (input, ctx) => {
                const value = input as { id: string; value: string }
                await ctx.query(
                    `insert into ${SELF_CHECK_PROBE_TABLE} (id, value) values ($1, $2) on conflict (id) do update set value = excluded.value`,
                    [value.id, value.value],
                )
                return { stored: true }
            },
            readStoredState: async (_input, ctx) =>
                ctx.query(
                    `select id, value from ${SELF_CHECK_PROBE_TABLE} order by id`,
                ),
        },
    ]
}
