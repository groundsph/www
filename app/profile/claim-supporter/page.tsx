import { Metadata } from "next"
import ClaimSupporter from "@/components/profile/ClaimSupporter"

export const metadata: Metadata = {
    title: "Claim Supporter Badge",
    description:
        "Link your Buy Me a Coffee donation to receive your GroundsPH Supporter badge",
}

export default function ClaimSupporterPage() {
    return <ClaimSupporter />
}
