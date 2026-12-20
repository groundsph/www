"use client"

import { createAuthClient } from "better-auth/react"
import { passkeyClient } from "@better-auth/passkey/client"
import { adminClient, lastLoginMethodClient } from "better-auth/client/plugins"
import { apiKeyClient } from "@better-auth/api-key/client"

export const authClient = createAuthClient({
    baseURL: process.env.NEXT_PUBLIC_APP_URL || "https://localhost:3000",
    plugins: [passkeyClient(), adminClient(), lastLoginMethodClient(), apiKeyClient()],
})

// Export common auth methods
export const { signIn, signUp, signOut, useSession } = authClient
