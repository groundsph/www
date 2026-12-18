import {
    getDailyFeatured,
    getAllCafes,
    getPublishedCafeCount,
} from "@/app/api/actions/cafe"
import { getUpcomingEvents } from "@/app/api/actions/events"
import { getPublishedBlogPosts } from "@/app/api/actions/blog"
import { getRecentReviews } from "@/app/api/actions/review"
import { getCafeMonthlyLeaderboard } from "@/app/api/actions/leaderboard"
import LandingHero from "@/components/landing/LandingHero"
import RecentlyAddedSection from "@/components/recent/RecentlyAddedSection"
import SubmitCafeSection from "@/components/recent/SubmitCafeSection"
import StoriesEventsSection from "@/components/recent/StoriesEventsSection"
import RecentReviewsSection from "@/components/recent/RecentReviewsSection"
import ActivityFeedWrapper from "@/components/feed/ActivityFeedWrapper"
import { CafeWithRatings } from "@/utils/types/extra"
import CafeLeaderboardSection from "@/components/landing/CafeLeaderboardSection"
import { PWAInstallInline } from "@/components/pwa"
import { buildSiteJsonLd } from "@/utils/seo/site"

// Dynamic rendering for Dokploy build compatibility
export const dynamic = "force-dynamic"

export default async function Home() {
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://grounds.ph"
    const jsonLd = buildSiteJsonLd(siteUrl)
    // Fetch data using server actions
    const [
        featured,
        recentlyAdded,
        cafeCount,
        upcomingEvents,
        blogResult,
        recentReviews,
        cafeLeaderboardResult,
    ] = await Promise.all([
        getDailyFeatured() as Promise<CafeWithRatings | null>,
        getAllCafes(1, 10, { exclude_hidden_gems: true }) as Promise<
            CafeWithRatings[]
        >,
        getPublishedCafeCount(),
        getUpcomingEvents(5),
        getPublishedBlogPosts({ pageSize: 4 }),
        getRecentReviews(6),
        getCafeMonthlyLeaderboard(null, 3),
    ])

    const latestPosts = blogResult.posts

    return (
        <>
            <script
                type='application/ld+json'
                dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
            />
            <LandingHero featured={featured} />

            {/* Stories & Events Section - Stories, then Events below */}
            <StoriesEventsSection
                latestPosts={latestPosts}
                upcomingEvents={upcomingEvents}
            />

            {/* Cafe Leaderboard */}
            <CafeLeaderboardSection topCafes={cafeLeaderboardResult.leaderboard} />

            <SubmitCafeSection cafeCount={cafeCount} />

            {/* Recently Added */}
            <RecentlyAddedSection cafes={recentlyAdded} />

            {/* Recent Reviews */}
            <RecentReviewsSection reviews={recentReviews} />

            {/* Activity Feed - Only shows for authenticated users with follows */}
            <ActivityFeedWrapper />

            {/* Supporters Section */}
            {/* <SupportersSection /> */}
            <PWAInstallInline />
        </>
    )
}
