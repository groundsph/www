export const ACCOUNT_HARD_DELETE_WINDOW_DAYS = 30
export const ACCOUNT_HARD_DELETE_WINDOW_MS =
    ACCOUNT_HARD_DELETE_WINDOW_DAYS * 24 * 60 * 60 * 1000

export const REAUTH_RECENT_SIGN_IN_SECONDS = 300
export const REAUTH_RECENT_SIGN_IN_MS = REAUTH_RECENT_SIGN_IN_SECONDS * 1000

export const ANONYMIZED_ACCOUNT_NAME = "Deleted user"
export const ANONYMIZED_EMAIL_DOMAIN = "deleted.invalid"

export const ACCOUNT_EXPORT_FORMAT = "groundsph.account.export"
export const ACCOUNT_EXPORT_VERSION = 1
export const ACCOUNT_EXPORT_FILENAME_PREFIX = "groundsph-export"
export const ACCOUNT_EXPORT_ENTRY_NAME = "groundsph-data.json"
