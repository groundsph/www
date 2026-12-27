import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

let search = new URLSearchParams("tab=connected-accounts")
let accounts: { id: string; provider: string; createdAt: Date }[] = []
const ok = () => Promise.resolve({ data: {}, error: null as null | Record<string, string> })
const linkSocial = mock(ok)
const unlinkAccount = mock(ok)
const signOut = mock(ok)
const getLinkedAccounts = mock(async () => accounts)

mock.module("next/navigation", () => ({ useSearchParams: () => search }))
mock.module("@/lib/auth-client", () => ({
    authClient: { linkSocial, unlinkAccount },
    signOut,
}))
mock.module("@/app/api/actions/auth", () => ({ getLinkedAccounts }))

const { default: ConnectedAccounts } = await import("@/components/profile/ConnectedAccounts")

const account = (provider: string, id = `${provider}-row`) => ({
    id,
    provider,
    createdAt: new Date(),
})

const row = async (name: string) =>
    within((await screen.findByRole("heading", { name })).closest("li")!)

beforeEach(() => {
    search = new URLSearchParams("tab=connected-accounts")
    accounts = []
    for (const fn of [linkSocial, unlinkAccount, signOut, getLinkedAccounts]) fn.mockClear()
})
afterEach(cleanup)

describe("ConnectedAccounts", () => {
    it.each(["Google", "Discord", "Apple"])(
        "connects %s, sending failures back to this tab",
        async (name) => {
            render(<ConnectedAccounts />)

            fireEvent.click((await row(name)).getByRole("button", { name: "Connect" }))

            expect(linkSocial).toHaveBeenCalledWith({
                provider: name.toLowerCase(),
                callbackURL: "/profile/settings?tab=connected-accounts",
                errorCallbackURL: "/profile/settings?tab=connected-accounts",
            })
        },
    )

    it.each([
        ["access_denied", "Connection cancelled. No account was added."],
        ["user_cancelled_authorize", "Connection cancelled. No account was added."],
        [
            "account_already_linked_to_different_user",
            "That account is already connected to another GroundsPH account.",
        ],
        ["invalid_code", "We couldn't connect that account. Please try again."],
    ])("says plainly what %s means and reads the list again", async (error, message) => {
        search = new URLSearchParams({ tab: "connected-accounts", error })

        render(<ConnectedAccounts />)

        expect((await screen.findByRole("alert")).textContent).toContain(message)
        expect((await row("Google")).getByText("Not connected")).toBeDefined()
        expect(getLinkedAccounts).toHaveBeenCalled()
    })

    it("reads the list again when the browser restores the page", async () => {
        render(<ConnectedAccounts />)
        await row("Google")
        accounts = [account("google")]

        window.dispatchEvent(
            Object.assign(new window.Event("pageshow"), { persisted: true }),
        )

        expect(await (await row("Google")).findByText("Connected")).toBeDefined()
    })

    it("disconnects every account of a provider", async () => {
        accounts = [account("google", "one"), account("google", "two")]
        render(<ConnectedAccounts />)

        fireEvent.click(await (await row("Google")).findByRole("button", { name: "Disconnect" }))

        await waitFor(() => expect(unlinkAccount).toHaveBeenCalledTimes(2))
        expect(unlinkAccount.mock.calls).toEqual([
            [{ accountId: "one" }],
            [{ accountId: "two" }],
        ] as never)
        await waitFor(() => expect(getLinkedAccounts).toHaveBeenCalledTimes(2))
    })

    it("shows why the last way to sign in stays", async () => {
        accounts = [account("discord")]
        unlinkAccount.mockResolvedValueOnce({
            data: {},
            error: { code: "LAST_SIGN_IN_METHOD", message: "Add a password first." },
        })
        render(<ConnectedAccounts />)

        fireEvent.click(await (await row("Discord")).findByRole("button", { name: "Disconnect" }))

        expect((await screen.findByRole("alert")).textContent).toContain("Add a password first.")
    })

    it("asks for a new sign-in when the session is too old", async () => {
        accounts = [account("apple")]
        unlinkAccount.mockResolvedValueOnce({
            data: {},
            error: { code: "SESSION_NOT_FRESH" },
        })
        render(<ConnectedAccounts />)
        fireEvent.click(await (await row("Apple")).findByRole("button", { name: "Disconnect" }))

        fireEvent.click(await screen.findByRole("button", { name: "Sign in again" }))

        await waitFor(() => expect(signOut).toHaveBeenCalled())
    })
})
