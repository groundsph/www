"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Trash2 } from "lucide-react"
import { deleteOwnAccount } from "@/app/api/actions/account"
import { authClient } from "@/lib/auth-client"
import { useNotification } from "@/components/layout/NotificationProvider"

export default function DeleteAccount() {
    const router = useRouter()
    const { addNotification } = useNotification()
    const [password, setPassword] = useState("")
    const [confirmation, setConfirmation] = useState("")
    const [isDeleting, setIsDeleting] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const canDelete = confirmation === "DELETE" && !isDeleting

    const handleDelete = async () => {
        if (!canDelete) return
        setIsDeleting(true)
        setError(null)
        try {
            const result = await deleteOwnAccount({
                confirm: confirmation,
                ...(password.length > 0 ? { password } : {}),
            })
            if (!result.success) {
                setError(result.error || "Unable to delete your account.")
                return
            }
            await authClient.signOut().catch(() => {})
            addNotification("Your account has been deleted.", "success")
            router.replace("/")
            router.refresh()
        } catch (err) {
            console.error("Delete account error:", err)
            setError("Unable to delete your account. Please try again.")
        } finally {
            setIsDeleting(false)
        }
    }

    return (
        <section className='mt-8 rounded-xl border border-red-500/30 bg-red-500/5 p-6'>
            <div className='flex items-center gap-2'>
                <Trash2 className='w-5 h-5 text-red-500' />
                <h3 className='text-lg font-semibold text-red-500'>
                    Delete Account
                </h3>
            </div>
            <p className='mt-2 text-sm text-text/70'>
                Permanently delete your GroundsPH profile and personal data.
                This option is available in-app for privacy and App Store
                requirements, including Apple Guideline 5.1.1(v).
            </p>
            <ul className='mt-3 list-disc space-y-1 pl-5 text-sm text-text/60'>
                <li>
                    Your profile is anonymised and your sessions, linked
                    accounts, API keys, devices, notifications, badges, media
                    uploads, claims and suggestions are removed immediately.
                </li>
                <li>
                    Submitted cafes are detached from your account, and blogs
                    and events you created are deleted.
                </li>
                <li>
                    Published reviews and visits may remain under an anonymised
                    tombstone account, and the account is permanently
                    hard-deleted within 30 days.
                </li>
            </ul>

            <div className='mt-5 space-y-3'>
                <div>
                    <label
                        htmlFor='delete-account-password'
                        className='mb-1 block text-sm font-medium text-text/80'
                    >
                        Current password (if you have one)
                    </label>
                    <input
                        id='delete-account-password'
                        type='password'
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        autoComplete='current-password'
                        placeholder='Leave blank for social or passkey accounts'
                        className='w-full rounded-lg border border-text/20 bg-background px-4 py-2 text-text focus:outline-none focus:ring-2 focus:ring-red-500/50'
                    />
                    <p className='mt-1 text-xs text-text/50'>
                        If you sign in with a social provider or passkey, sign
                        out and sign back in within 5 minutes before deleting.
                    </p>
                </div>

                <div>
                    <label
                        htmlFor='delete-account-confirmation'
                        className='mb-1 block text-sm font-medium text-text/80'
                    >
                        Type DELETE to confirm
                    </label>
                    <input
                        id='delete-account-confirmation'
                        type='text'
                        value={confirmation}
                        onChange={(event) => setConfirmation(event.target.value)}
                        autoComplete='off'
                        placeholder='DELETE'
                        className='w-full rounded-lg border border-text/20 bg-background px-4 py-2 text-text focus:outline-none focus:ring-2 focus:ring-red-500/50'
                    />
                </div>

                {error && (
                    <div
                        role='alert'
                        className='rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500'
                    >
                        {error}
                    </div>
                )}

                <button
                    type='button'
                    onClick={handleDelete}
                    disabled={!canDelete}
                    className='flex items-center justify-center gap-2 rounded-lg bg-red-500 px-4 py-3 font-semibold text-white transition-colors hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-50'
                >
                    {isDeleting ? (
                        <Loader2 className='w-4 h-4 animate-spin' />
                    ) : (
                        <Trash2 className='w-4 h-4' />
                    )}
                    {isDeleting ? "Deleting account..." : "Delete my account"}
                </button>
            </div>
        </section>
    )
}
