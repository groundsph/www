import {
    ACCOUNT_HARD_DELETE_WINDOW_DAYS,
    REAUTH_RECENT_SIGN_IN_SECONDS,
} from "./constants"

export interface PrivacyInventory {
    version: string
    updated_at: string
    data_collected: Array<{
        category: string
        fields: string[]
        purpose: string
        shared_with: string[]
    }>
    retention: Record<
        string,
        {
            days: number | null
            description: string
        }
    >
    deletion: {
        endpoint: string
        reauthentication_required: boolean
        reauthentication_methods: string[]
        confirmation_required: string
        hard_delete_within_days: number
        hard_delete_description: string
        sessions_revoked_immediately: boolean
        push_tokens_deleted_immediately: boolean
        personal_data_anonymised_immediately: boolean
        reviews_and_visits_retained_under_tombstone: boolean
        in_app_available: boolean
        in_app_path: string
        app_store_requirement: string
        export_endpoint: string
        export_format: string
    }
}

/**
 * The one inventory both the app's privacy declarations and the privacy
 * policy text are generated from. It touches no database so it is cheap to
 * fetch and cannot drift with a migration.
 */
export function buildPrivacyInventory(): PrivacyInventory {
    return {
        version: "1",
        updated_at: "2026-12-30",
        data_collected: [
            {
                category: "contact_info",
                fields: ["email", "name", "phone_number"],
                purpose: "Account authentication, replies and service notices.",
                shared_with: ["email delivery provider"],
            },
            {
                category: "profile",
                fields: ["username", "image", "bio", "supporter_status", "dietary_allergens"],
                purpose: "The public profile and menu allergen warnings.",
                shared_with: [],
            },
            {
                category: "user_content",
                fields: [
                    "reviews",
                    "photos",
                    "collections",
                    "crawls",
                    "blog_posts",
                    "events",
                    "cafe_submissions",
                ],
                purpose: "The content the person publishes on GroundsPH.",
                shared_with: [],
            },
            {
                category: "location",
                fields: ["visit_cafe_id", "visit_timestamp"],
                purpose: "Recording a Visit; precise location samples are not stored.",
                shared_with: [],
            },
            {
                category: "identifiers",
                fields: ["user_id", "device_id", "push_token", "session_token"],
                purpose: "Sessions, registered devices and notification delivery.",
                shared_with: ["push notification service"],
            },
            {
                category: "usage_data",
                fields: ["page_views", "search_queries", "chat_messages"],
                purpose: "Operating, ranking and improving the product.",
                shared_with: ["AI model provider for server chat"],
            },
            {
                category: "diagnostics",
                fields: ["crash_reports", "non_fatal_errors", "app_version", "os_version"],
                purpose: "Diagnosing failures reported by the app.",
                shared_with: [],
            },
            {
                category: "payment_records",
                fields: [
                    "supporter_subscription",
                    "provider",
                    "environment",
                    "amount",
                    "currency",
                    "transaction_id",
                    "signed_at",
                ],
                purpose:
                    "Recognising Supporter status, including App Store purchases linked to the account, and meeting tax obligations.",
                shared_with: ["payment processor", "Apple App Store"],
            },
            {
                category: "moderation_records",
                fields: ["reports", "audit_logs", "moderation_notes"],
                purpose: "Keeping the catalogue safe and resolving abuse reports.",
                shared_with: [],
            },
            {
                category: "push_tokens",
                fields: ["device_token", "widget_push_token", "notification_preferences"],
                purpose: "Delivering the notifications the person enabled.",
                shared_with: ["Apple Push Notification service", "push notification service"],
            },
        ],
        retention: {
            sessions: {
                days: 7,
                description: "Session rows expire after 7 days and are deleted immediately on account deletion.",
            },
            system_logs: {
                days: 180,
                description:
                    "Audit logs are pruned after log_retention_days (default 180 days); moderation records may be kept longer where required.",
            },
            deleted_accounts: {
                days: ACCOUNT_HARD_DELETE_WINDOW_DAYS,
                description: `A deleted account is anonymised immediately and permanently hard-deleted within ${ACCOUNT_HARD_DELETE_WINDOW_DAYS} days.`,
            },
            reviews: {
                days: null,
                description:
                    "Published reviews remain under an anonymised tombstone account after deletion rather than disappearing.",
            },
            visits: {
                days: null,
                description:
                    "Recorded Visits remain under an anonymised tombstone account after deletion rather than disappearing.",
            },
            payment_records: {
                days: null,
                description:
                    "Supporter payment records are retained separately where tax and accounting law requires them.",
            },
            moderation_records: {
                days: null,
                description:
                    "Abuse and moderation records may be retained to keep the catalogue safe.",
            },
            rate_limit_buckets: {
                days: null,
                description:
                    "Fixed-window rate-limit counters are operational state with no personal data and are overwritten as buckets are reused.",
            },
            client_error_reports: {
                days: null,
                description:
                    "Diagnostic crash and non-fatal reports are kept for troubleshooting until an operator purge.",
            },
        },
        deletion: {
            endpoint: "DELETE /v1/me",
            reauthentication_required: true,
            reauthentication_methods: [
                "password",
                "passkey",
                `recent_sign_in_within_${REAUTH_RECENT_SIGN_IN_SECONDS}_seconds`,
            ],
            confirmation_required: "DELETE",
            hard_delete_within_days: ACCOUNT_HARD_DELETE_WINDOW_DAYS,
            hard_delete_description: `Account data is permanently hard-deleted within ${ACCOUNT_HARD_DELETE_WINDOW_DAYS} days of deletion.`,
            sessions_revoked_immediately: true,
            push_tokens_deleted_immediately: true,
            personal_data_anonymised_immediately: true,
            reviews_and_visits_retained_under_tombstone: true,
            in_app_available: true,
            in_app_path: "Profile → Settings → Privacy → Delete Account",
            app_store_requirement:
                "Available in-app for privacy and App Store compliance, including Apple Guideline 5.1.1(v).",
            export_endpoint: "GET /v1/me/export",
            export_format: "application/zip",
        },
    }
}
