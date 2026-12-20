export interface RouteRegistrar {
    get(
        path: string,
        handler: (context: never) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    post(
        path: string,
        handler: (context: never) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    patch(
        path: string,
        handler: (context: never) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    put(
        path: string,
        handler: (context: never) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    delete(
        path: string,
        handler: (context: never) => unknown,
        options?: Record<string, unknown>,
    ): unknown
}

export interface MeProfile {
    id: string
    username: string | null
    display_name: string
    avatar_url: string | null
    bio: string | null
    role: string
    is_supporter: boolean
    support_since: string | null
    supporter_expires_at: string | null
    total_contribution: number
    profile_completed: boolean
    is_private: boolean
    moderator_regions: string[] | null
    dietary_allergens: string[] | null
    created_at: string
    updated_at: string
}

export interface PublicProfile {
    id: string
    username: string | null
    display_name: string
    avatar_url: string | null
    bio: string | null
    role: string
    is_supporter: boolean
    support_since: string | null
    supporter_expires_at: string | null
    total_contribution: number
    profile_completed: boolean
    is_private: boolean
    moderator_regions: string[] | null
    created_at: string
    updated_at: string
}

export interface MeProfilePatch {
    display_name?: string
    bio?: string | null
    avatar_url?: string | null
    username?: string
    profile_completed?: boolean
    dietary_allergens?: string[] | null
}

export interface MeSession {
    id: string
    created_at: string
    updated_at: string
    expires_at: string
    ip_address: string | null
    user_agent: string | null
    current: boolean
}

export interface MeApiKey {
    id: string
    name: string | null
    prefix: string | null
    start: string | null
    created_at: string
    expires_at: string | null
    enabled: boolean
}

export interface MeLinkedAccount {
    provider: string
    created_at: string
}

export interface MeAuthMethods {
    has_passkey: boolean
    has_password: boolean
    has_oauth: boolean
    has_totp: false
    methods: string[]
    linked_accounts: MeLinkedAccount[]
    unavailable_methods: string[]
    totp: {
        available: false
        reason: string
    }
}
