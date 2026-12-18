import { Metadata } from "next"
import { Suspense } from "react"
import AuthPageContent from "@/components/auth/AuthPage"

export const metadata: Metadata = {
    title: "Auth",
    description: "Sign in or create your GroundsPH account",
    robots: { index: false, follow: false },
}

export default function AuthPage() {
    return (
        <Suspense fallback={<AuthLoading />}>
            <AuthPageContent />
        </Suspense>
    )
}

function AuthLoading() {
    return (
        <main className='w-full min-h-screen flex items-center justify-center'>
            <div className='text-text/50'>Loading...</div>
        </main>
    )
}
