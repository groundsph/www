import { sql, type SQL } from "drizzle-orm"
import { user } from "../../../db/schema"

export interface SupporterStatus {
    isSupporter: boolean | null
    supporterExpiresAt: Date | null
}

export function isActiveSupporter(
    status: SupporterStatus | null | undefined,
    now: Date = new Date(),
): boolean {
    if (!status?.isSupporter) return false
    if (status.supporterExpiresAt === null) return true
    return status.supporterExpiresAt.getTime() > now.getTime()
}

export function activeSupporterCondition(now: Date): SQL<boolean> {
    return sql<boolean>`(coalesce(${user.isSupporter}, false) and (${user.supporterExpiresAt} is null or ${user.supporterExpiresAt} > ${now}))`
}

export function toDateOrNull(value: unknown): Date | null {
    if (value === null || value === undefined) return null
    const date = value instanceof Date ? value : new Date(String(value))
    return Number.isNaN(date.getTime()) ? null : date
}

function supporterFlag(value: unknown): boolean | null {
    if (value === null || value === undefined) return null
    return Boolean(value)
}

export function isActiveSupporterRow<Row extends object>(
    row: Row | null | undefined,
    now: Date = new Date(),
    aliasPrefix = "",
): boolean {
    if (!row) return false
    const record = row as Record<string, unknown>
    const keys =
        aliasPrefix === ""
            ? {
                  isSupporter: ["is_supporter", "isSupporter"],
                  supporterExpiresAt: [
                      "supporter_expires_at",
                      "supporterExpiresAt",
                  ],
              }
            : {
                  isSupporter: [
                      `${aliasPrefix}_is_supporter`,
                      `${aliasPrefix}IsSupporter`,
                  ],
                  supporterExpiresAt: [
                      `${aliasPrefix}_supporter_expires_at`,
                      `${aliasPrefix}SupporterExpiresAt`,
                  ],
              }
    return isActiveSupporter(
        {
            isSupporter: supporterFlag(
                record[keys.isSupporter[0]!] ?? record[keys.isSupporter[1]!],
            ),
            supporterExpiresAt: toDateOrNull(
                record[keys.supporterExpiresAt[0]!] ??
                    record[keys.supporterExpiresAt[1]!],
            ),
        },
        now,
    )
}
