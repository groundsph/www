import { expect, test } from "bun:test"
import { BADGE_NAME, earnedBadgeNames } from "../badge-rules"

test("the supporter badge rule awards the GroundsPH Supporter badge", () => {
    expect(BADGE_NAME.GROUNDS_SUPPORTER).toBe("GroundsPH Supporter")
    expect(
        earnedBadgeNames({
            scoutCount: 0,
            reviewCount: 0,
            isSupporter: true,
            maxVisitsAtOneCafe: 0,
            visitedRegions: [],
        })
    ).toEqual(["GroundsPH Supporter"])
})
