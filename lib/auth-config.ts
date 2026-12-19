import { betterAuth, type BetterAuthOptions } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { eq } from "drizzle-orm"
import { db } from "@/db"
import { profileFieldsForNewUser } from "@/utils/auth/profile-provisioning"
import { admin, apiKey, lastLoginMethod } from "better-auth/plugins"
import { createAccessControl } from "better-auth/plugins/access"
import { defaultStatements } from "better-auth/plugins/admin/access"
import { oidcProvider } from "better-auth/plugins/oidc-provider"
import { passkey } from "@better-auth/passkey"
import * as authSchema from "@/db/schema/auth"
import bcrypt from "bcrypt"
import { APIError } from "better-call"

/** Roles Better Auth's admin plugin validates for `user.role`. */
const roleAccessControl = createAccessControl(defaultStatements)
const authRoles = {
    user: roleAccessControl.newRole({ user: [], session: [] }),
    writer: roleAccessControl.newRole({ user: ["get", "update"], session: [] }),
    moderator: roleAccessControl.newRole({
        user: ["get", "list", "update", "ban"],
        session: ["list", "revoke"],
    }),
    admin: roleAccessControl.newRole({
        user: [
            "create",
            "list",
            "set-role",
            "ban",
            "impersonate",
            "delete",
            "set-password",
            "get",
            "update",
        ],
        session: ["list", "revoke", "delete"],
    }),
}

function joinOrigins(): string[] {
    const origins = [
        process.env.NEXT_PUBLIC_APP_URL || "https://localhost:3000",
        "groundsph://",
    ]
    return [...new Set(origins)]
}

function cookieDomainForScope(): string | undefined {
    const explicit = process.env.AUTH_COOKIE_DOMAIN?.trim()
    if (explicit) return explicit
    const authUrl = process.env.BETTER_AUTH_URL ?? process.env.NEXT_PUBLIC_APP_URL
    if (!authUrl) return process.env.NODE_ENV === "production" ? "grounds.ph" : undefined
    try {
        const hostname = new URL(authUrl).hostname.toLowerCase()
        if (hostname === "grounds.ph" || hostname.endsWith(".grounds.ph")) {
            return "grounds.ph"
        }
    } catch {
        // Invalid URL: leave host-scoped cookies off rather than guessing.
    }
    return undefined
}

const oauthCookieDomain = cookieDomainForScope()

const nativeOAuthRedirectUrls = (
    process.env.NATIVE_OAUTH_REDIRECT_URIS ?? "groundsph://auth/callback"
)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)

const trustedNativeClients = [
    {
        clientId: process.env.NATIVE_OAUTH_CLIENT_ID?.trim() || "groundsph-ios",
        name: "GroundsPH iOS",
        type: "native" as const,
        redirectUrls: nativeOAuthRedirectUrls,
        disabled: false,
        metadata: {},
        skipConsent: true,
    },
]

export const authConfig = {
    database: drizzleAdapter(db, {
        provider: "pg",
        schema: {
            user: authSchema.user,
            session: authSchema.session,
            account: authSchema.account,
            verification: authSchema.verification,
            passkey: authSchema.passkey,
            apikey: authSchema.apikey,
            oauthApplication: authSchema.oauthApplication,
            oauthAccessToken: authSchema.oauthAccessToken,
            oauthConsent: authSchema.oauthConsent,
        },
    }),
    databaseHooks: {
        user: {
            create: {
                before: async (user) => {
                    if (user.email?.toLowerCase().endsWith("@grounds.ph")) {
                        throw new APIError("BAD_REQUEST", {
                            message:
                                "Signups with @grounds.ph email addresses are not allowed. Please use a different email.",
                        })
                    }
                },
                after: async (user, context) => {
                    const adapterId =
                        context?.context.adapter.options?.adapterConfig?.adapterId
                    // The in-memory adapter strips columns outside Better Auth's
                    // declared schema; the real Postgres table carries them.
                    if (adapterId === "memory") return

                    const rows = await db
                        .select({ username: authSchema.user.username })
                        .from(authSchema.user)
                    const existingUsernames = rows
                        .map((row) => row.username)
                        .filter((username): username is string => Boolean(username))

                    await db
                        .update(authSchema.user)
                        .set(
                            profileFieldsForNewUser(
                                { id: user.id, email: user.email },
                                existingUsernames
                            )
                        )
                        .where(eq(authSchema.user.id, user.id))
                },
            },
        },
    },
    advanced: {
        database: {
            generateId: false
        },
        crossSubDomainCookies: oauthCookieDomain
            ? { enabled: true, domain: oauthCookieDomain }
            : { enabled: false },
    },
    emailAndPassword: {
        enabled: true,
        requireEmailVerification: false,
        minPasswordLength: 12,
        password: {
            hash: async (password) => {
                // Validate password requirements before hashing
                const errors: string[] = []
                if (password.length < 12) errors.push("at least 12 characters")
                if (!/[A-Z]/.test(password)) errors.push("one uppercase letter")
                if (!/[a-z]/.test(password)) errors.push("one lowercase letter")
                if (!/[0-9]/.test(password)) errors.push("one number")
                if (!/[^A-Za-z0-9]/.test(password)) errors.push("one special character")

                if (errors.length > 0) {
                    throw new Error(`Password must contain ${errors.join(", ")}`)
                }

                return await bcrypt.hash(password, 10);
            },
            verify: async ({ hash, password }) => {
                return await bcrypt.compare(password, hash);
            }
        }
    },
    socialProviders: {
        google: {
            clientId: process.env.GOOGLE_CLIENT_ID || "",
            clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
        },
        // facebook: {
        //     clientId: process.env.FACEBOOK_CLIENT_ID || "",
        //     clientSecret: process.env.FACEBOOK_CLIENT_SECRET || "",
        // },
        discord: {
            clientId: process.env.DISCORD_CLIENT_ID || "",
            clientSecret: process.env.DISCORD_CLIENT_SECRET || "",
        },
        apple: {
            clientId: process.env.APPLE_CLIENT_ID || "",
            clientSecret: process.env.APPLE_CLIENT_SECRET || "",
            ...(process.env.APPLE_APP_BUNDLE_IDENTIFIER
                ? { appBundleIdentifier: process.env.APPLE_APP_BUNDLE_IDENTIFIER }
                : {}),
        },
    },
    plugins: [
        admin({
            adminUserIds: process.env.ADMIN_USER_IDS?.split(",") || [],
            defaultRole: "user",
            adminRoles: ["admin", "moderator"],
            roles: authRoles,
        }),
        passkey(),
        lastLoginMethod(),
        apiKey(),
        oidcProvider({
            loginPage: process.env.NATIVE_OAUTH_LOGIN_PAGE?.trim() || "/sign-in",
            requirePKCE: true,
            allowPlainCodeChallengeMethod: false,
            trustedClients: trustedNativeClients,
        }),
    ],
    account: {
        accountLinking: {
            enabled: true,
            trustedProviders: ["google", /* "facebook", */ "discord"],
            allowDifferentEmails: true,
        },
    },
    session: {
        expiresIn: 60 * 60 * 24 * 7, // 7 days
        updateAge: 60 * 60 * 24, // 1 day
        cookieCache: {
            enabled: true,
            maxAge: 15 * 60, // 15 minutes (was 5, increased to reduce DB lookups)
        },
    },
    rateLimit: {
        enabled: true,
        window: 60, // 1 minute
        max: 100, // 100 requests per minute (was 10, too aggressive)
    },
    trustedOrigins: joinOrigins(),
} satisfies BetterAuthOptions

export const auth = betterAuth(authConfig)

export type Session = typeof auth.$Infer.Session
export type User = typeof auth.$Infer.Session.user
