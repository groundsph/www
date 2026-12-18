import { describe, expect, it } from "bun:test"
import {
    DEFAULT_PASSPORT,
    DEFAULT_STATS,
    baseUsernameFromEmail,
    chooseUniqueUsername,
    profileFieldsForNewUser,
} from "@/utils/auth/profile-provisioning"

describe("baseUsernameFromEmail", () => {
    it("derives a sanitized username from the email local part", () => {
        expect(baseUsernameFromEmail("jane.doe+tag@example.com", "abc")).toBe(
            "janedoetag"
        )
        expect(baseUsernameFromEmail("Jane_Doe@example.com", "abc")).toBe("Jane_Doe")
    })

    it("falls back to the id when the email is missing or too short", () => {
        const id = "12345678-aaaa-bbbb-cccc-1234567890ab"
        expect(baseUsernameFromEmail("ab@example.com", id)).toBe("user_12345678")
        expect(baseUsernameFromEmail(null, id)).toBe("user_12345678")
        expect(baseUsernameFromEmail(undefined, id)).toBe("user_12345678")
    })
})

describe("chooseUniqueUsername", () => {
    it("keeps the base username when it is free", () => {
        expect(chooseUniqueUsername("alice", ["bob"])).toBe("alice")
    })

    it("appends an incrementing counter until the username is free", () => {
        expect(chooseUniqueUsername("alice", ["alice"])).toBe("alice1")
        expect(chooseUniqueUsername("alice", ["alice", "alice1", "alice2"])).toBe("alice3")
    })
})

describe("profileFieldsForNewUser", () => {
    it("builds the profile columns with the same defaults as the profile trigger", () => {
        expect(
            profileFieldsForNewUser(
                { id: "12345678-aaaa-bbbb-cccc-1234567890ab", email: "new@example.com" },
                ["someone"]
            )
        ).toEqual({
            username: "new",
            bio: null,
            isSupporter: false,
            supportSince: null,
            supporterExpiresAt: null,
            totalContribution: 0,
            profileCompleted: false,
            isPrivate: false,
            passport: DEFAULT_PASSPORT,
            stats: DEFAULT_STATS,
            moderatorRegions: null,
            dietaryAllergens: null,
        })
    })
})
