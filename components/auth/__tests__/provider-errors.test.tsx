import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

let search = new URLSearchParams()
const social = mock(() => Promise.resolve({ data: {}, error: null }))

mock.module("next/navigation", () => ({
    useSearchParams: () => search,
    useRouter: () => ({ push: () => {}, replace: () => {} }),
}))
mock.module("@/lib/auth-client", () => ({
    signIn: { social, email: mock(), passkey: mock(async () => ({})) },
    signUp: { email: mock() },
    authClient: { getLastUsedLoginMethod: () => null },
}))
mock.module("@/components/layout/AuthProvider", () => ({
    useAuth: () => ({ user: null, refreshProfile: () => {} }),
}))
const addNotification = mock()
mock.module("@/components/layout/NotificationProvider", () => ({
    useNotification: () => ({ addNotification }),
}))
mock.module("@/app/api/actions/profile", () => ({
    checkUsernameAvailability: mock(),
    updateProfile: mock(),
}))

Object.assign(globalThis, { PublicKeyCredential: {} })
const { default: AuthPage } = await import("@/components/auth/AuthPage")

beforeEach(() => {
    search = new URLSearchParams()
    social.mockClear()
})
afterEach(cleanup)

describe("AuthPage provider errors", () => {
    it.each(["Google", "Discord", "Apple"])("brings %s errors back to this page", async (name) => {
        search = new URLSearchParams({ redirect: "/cafes/a?b=1" })
        render(<AuthPage />)

        fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }))

        await waitFor(() =>
            expect(social).toHaveBeenCalledWith({
                provider: name.toLowerCase(),
                callbackURL: "/cafes/a?b=1",
                errorCallbackURL: "/auth?redirect=%2Fcafes%2Fa%3Fb%3D1",
            }),
        )
    })

    it.each([
        [
            "account_not_linked",
            "An account with this email already exists. Sign in to it, then connect this provider in Settings.",
        ],
        ["access_denied", "Sign-in was cancelled."],
        ["invalid_code", "We couldn't sign you in. Please try again."],
    ])("says plainly what %s means", (error, message) => {
        search = new URLSearchParams({ error })

        render(<AuthPage />)

        expect(screen.getByRole("alert").textContent).toContain(message)
    })
})
