"use client"

import { Check, Loader2 } from "lucide-react"
import { useSearchParams } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import { getLinkedAccounts, type LinkedAccount } from "@/app/api/actions/auth"
import { authClient, signOut } from "@/lib/auth-client"
import { describeProviderError } from "@/utils/auth/oauth-error"

const SETTINGS_PATH = "/profile/settings?tab=connected-accounts"

const PROVIDERS = [
    {
        id: "google",
        name: "Google",
        badge: "w-10 h-10 flex items-center justify-center bg-white rounded-full p-2 border border-text/10",
        icon: (
            <svg
                viewBox='0 0 24 24'
                className='w-full h-full'
                xmlns='http://www.w3.org/2000/svg'
            >
                <path
                    d='M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z'
                    fill='#4285F4'
                />
                <path
                    d='M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z'
                    fill='#34A853'
                />
                <path
                    d='M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z'
                    fill='#FBBC05'
                />
                <path
                    d='M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z'
                    fill='#EA4335'
                />
            </svg>
        ),
    },
    {
        id: "discord",
        name: "Discord",
        badge: "w-10 h-10 flex items-center justify-center bg-[#5865F2] text-white rounded-full p-2",
        icon: (
            <svg
                viewBox='0 0 24 24'
                className='w-full h-full fill-current'
                xmlns='http://www.w3.org/2000/svg'
            >
                <path d='M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.419 0 1.334-.956 2.419-2.157 2.419zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.419 0 1.334-.946 2.419-2.157 2.419z' />
            </svg>
        ),
    },
    {
        id: "apple",
        name: "Apple",
        badge: "w-10 h-10 flex items-center justify-center bg-text text-background rounded-full p-2",
        icon: (
            <svg
                viewBox='0 0 24 24'
                className='w-full h-full fill-current'
                xmlns='http://www.w3.org/2000/svg'
            >
                <path d='M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701' />
            </svg>
        ),
    },
] as const

type ProviderId = (typeof PROVIDERS)[number]["id"]

const BUTTON =
    "text-sm text-text hover:text-primary font-medium px-4 py-2 border border-text/20 hover:border-primary rounded-lg transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"

export default function ConnectedAccounts() {
    const returnedError = useSearchParams().get("error")
    const [accounts, setAccounts] = useState<LinkedAccount[] | null>(null)
    const [busy, setBusy] = useState<ProviderId | null>(null)
    const [needsSignIn, setNeedsSignIn] = useState(false)
    const [message, setMessage] = useState(() =>
        returnedError ? describeProviderError(returnedError, "connect") : null
    )

    const readAccounts = useCallback(async () => {
        try {
            setAccounts(await getLinkedAccounts())
        } catch (error) {
            console.error("Error fetching linked accounts:", error)
            setMessage("We couldn't load your connected accounts. Reload the page to try again.")
        }
    }, [])

    useEffect(() => {
        void readAccounts()
        // Going back from the provider's screen restores this page as it was left.
        const restored = (event: PageTransitionEvent) => {
            if (!event.persisted) return
            setBusy(null)
            void readAccounts()
        }
        window.addEventListener("pageshow", restored)
        return () => window.removeEventListener("pageshow", restored)
    }, [readAccounts])

    useEffect(() => {
        if (!returnedError) return
        // So a reload does not report the same attempt again.
        window.history.replaceState(null, "", SETTINGS_PATH)
    }, [returnedError])

    const connect = async (provider: ProviderId) => {
        setBusy(provider)
        setMessage(null)
        try {
            const { error } = await authClient.linkSocial({
                provider,
                callbackURL: SETTINGS_PATH,
                errorCallbackURL: SETTINGS_PATH,
            })
            if (!error) return
            setMessage(error.message || "We couldn't connect that account. Please try again.")
        } catch (error) {
            console.error("Link error:", error)
            setMessage("We couldn't connect that account. Please try again.")
        }
        setBusy(null)
    }

    const disconnect = async (provider: ProviderId, rows: LinkedAccount[]) => {
        setBusy(provider)
        setMessage(null)
        setNeedsSignIn(false)
        try {
            for (const { id } of rows) {
                const { error } = await authClient.unlinkAccount({ accountId: id })
                if (!error) continue
                if (error.code === "SESSION_NOT_FRESH") {
                    setNeedsSignIn(true)
                    setMessage("For your security, sign in again before disconnecting an account.")
                } else {
                    setMessage(
                        error.message || "We couldn't disconnect that account. Please try again."
                    )
                }
                break
            }
        } catch (error) {
            console.error("Unlink error:", error)
            setMessage("We couldn't disconnect that account. Please try again.")
        }
        await readAccounts()
        setBusy(null)
    }

    const signInAgain = async () => {
        await signOut()
        window.location.href = `/auth?redirect=${encodeURIComponent(SETTINGS_PATH)}`
    }

    return (
        <>
            {message && (
                <div
                    role='alert'
                    className='mb-4 p-4 border border-text/20 bg-background rounded-xl flex flex-wrap items-center justify-between gap-3 text-sm'
                >
                    <p>{message}</p>
                    {needsSignIn && (
                        <button type='button' onClick={signInAgain} className={BUTTON}>
                            Sign in again
                        </button>
                    )}
                </div>
            )}
            {accounts === null ? (
                <div className='flex items-center justify-center py-12'>
                    <Loader2 className='w-6 h-6 animate-spin text-text opacity-40' />
                </div>
            ) : (
                <ul className='space-y-4'>
                    {PROVIDERS.map(({ id, name, badge, icon }) => {
                        const rows = accounts.filter((account) => account.provider === id)
                        const isConnected = rows.length > 0
                        return (
                            <li
                                key={id}
                                className='flex items-center justify-between p-4 bg-background border border-text/10 rounded-xl'
                            >
                                <div className='flex items-center gap-3'>
                                    <div className={badge}>{icon}</div>
                                    <div>
                                        <h3 className='font-medium'>{name}</h3>
                                        {isConnected ? (
                                            <p className='text-sm text-green-600 flex items-center gap-1'>
                                                <Check className='w-3 h-3' /> Connected
                                            </p>
                                        ) : (
                                            <p className='text-sm text-text/50'>Not connected</p>
                                        )}
                                    </div>
                                </div>
                                <button
                                    type='button'
                                    onClick={() =>
                                        isConnected ? disconnect(id, rows) : connect(id)
                                    }
                                    disabled={busy !== null}
                                    className={BUTTON}
                                >
                                    {busy === id && <Loader2 className='w-3 h-3 animate-spin' />}
                                    {isConnected ? "Disconnect" : "Connect"}
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
        </>
    )
}
