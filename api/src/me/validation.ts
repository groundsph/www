import { ALLERGENS, isAllergen, normalizeAllergens } from "@/utils/allergens"
import { ApiError } from "../contract/errors"

export const USERNAME_MIN_LENGTH = 3
export const USERNAME_MAX_LENGTH = 30
const USERNAME_PATTERN = /^[a-z0-9_]+$/

export function failField(
    field: string,
    reason: string,
    message = reason,
): never {
    throw new ApiError("validation_failed", {
        message,
        details: {
            field,
            reason,
            issues: [{ path: field, message: reason }],
        },
    })
}

export function normalizeUsername(raw: string): string {
    return raw.trim().toLowerCase()
}

export function validateUsername(raw: string): string {
    const username = normalizeUsername(raw)
    if (username.length < USERNAME_MIN_LENGTH) {
        failField(
            "username",
            `Username must be at least ${USERNAME_MIN_LENGTH} characters.`,
        )
    }
    if (username.length > USERNAME_MAX_LENGTH) {
        failField(
            "username",
            `Username must be at most ${USERNAME_MAX_LENGTH} characters.`,
        )
    }
    if (!USERNAME_PATTERN.test(username)) {
        failField(
            "username",
            "Username may only contain lowercase letters, numbers and underscores.",
        )
    }
    return username
}

export function validateDietaryAllergens(values: readonly string[]): string[] {
    const invalid = values.filter((value) => !isAllergen(value))
    if (invalid.length > 0) {
        failField(
            "dietary_allergens",
            `Unknown allergen token: ${invalid[0]}. Allowed: ${ALLERGENS.join(", ")}.`,
        )
    }
    return normalizeAllergens(values)
}

export function validatePasswordPolicyMessage(password: string, field: string): void {
    if (password.length > 128) {
        failField(field, "Password must be at most 128 characters.")
    }
}
