/** Normalise a nullable username for profile/list responses. */
export function normalizeUsername<T extends { username: string | null }>(
    row: T,
): Omit<T, "username"> & { username: string } {
    return { ...row, username: row.username ?? "" }
}
