import { ApiError } from "../contract/errors"

export function failValidation(path: string, message: string): never {
    throw new ApiError("validation_failed", {
        details: {
            issues: [{ path, message }],
        },
    })
}
