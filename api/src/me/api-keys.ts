import { createHash, randomInt } from "node:crypto"

export const MAX_API_KEYS_PER_USER = 3

const KEY_ALPHABET =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
const API_KEY_LENGTH = 64

/** Same key shape as the shared Better Auth API-key plugin: 64 letters. */
export function generateApiKey(): string {
    let key = ""
    for (let index = 0; index < API_KEY_LENGTH; index += 1) {
        key += KEY_ALPHABET[randomInt(KEY_ALPHABET.length)]
    }
    return key
}

/** Same storage form as Better Auth's defaultKeyHasher. */
export function hashApiKey(key: string): string {
    return createHash("sha256").update(key).digest("base64url")
}
