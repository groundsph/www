import { Metadata } from "next"
import Profile from "@/components/profile/Profile"

export const metadata: Metadata = {
    title: "Your Profile",
    description:
        "View and manage your GroundsPH profile, stats, passport, and badge collection.",
}

export default function ProfilePage() {
    return <Profile />
}
