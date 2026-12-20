import { and, db, eq } from "@/db"
import { user, userFollows } from "@/db/schema"
import { ApiError } from "../contract/errors"

export interface VisibleProfile {
    id: string
    username: string
    isPrivate: boolean
}

/**
 * Resolve a profile by username and enforce privacy at the same seam.
 *
 * A missing profile and a private profile the viewer may not see produce the
 * exact same `not_found` error so the API never confirms an account exists.
 * The viewer is always the session's user id, never a request parameter.
 */
export async function resolveVisibleProfile(
    username: string,
    viewerId: string | null,
): Promise<VisibleProfile> {
    const [target] = await db
        .select({
            id: user.id,
            username: user.username,
            isPrivate: user.isPrivate,
        })
        .from(user)
        .where(eq(user.username, username))
        .limit(1)

    if (!target) throw new ApiError("not_found")

    const isPrivate = target.isPrivate ?? false
    if (isPrivate && viewerId !== target.id) {
        if (!viewerId) throw new ApiError("not_found")
        const [follow] = await db
            .select({ id: userFollows.id })
            .from(userFollows)
            .where(
                and(
                    eq(userFollows.followerId, viewerId),
                    eq(userFollows.followingId, target.id),
                ),
            )
            .limit(1)
        if (!follow) throw new ApiError("not_found")
    }

    return {
        id: target.id,
        username: target.username ?? "",
        isPrivate,
    }
}
