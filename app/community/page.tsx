import { Metadata } from "next"
import { Suspense } from "react"
import CommunityPage from "@/components/community/CommunityPage"
import {
    getPublicCollections,
    getPublicCafeCrawls,
} from "@/app/api/actions/community"
import { getUpcomingEvents } from "@/app/api/actions/events"
import { getFeaturedPosts, getPublishedBlogPosts } from "@/app/api/actions/blog"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
    title: "Community",
    description:
        "Discover curated cafe collections, connect with coffee enthusiasts, and find upcoming events across the Philippines.",
    keywords: [
        "coffee community Philippines", "cafe crawls", "cafe collections",
        "coffee events Philippines", "coffee enthusiasts",
    ],
    openGraph: {
        title: "Community | GroundsPH",
        description:
            "Explore collections, meet fellow coffee lovers, and discover events near you.",
    },
}

export default async function Page({
    searchParams,
}: {
    searchParams: Promise<{ tab?: string; page?: string }>
}) {
    const params = await searchParams
    const initialTab = params.tab || "blogs"
    const blogsPage = parseInt(params.page || "1")

    // Fetch initial data for all tabs in parallel with error handling
    let crawlsData = { crawls: [] as Awaited<ReturnType<typeof getPublicCafeCrawls>>['crawls'], total: 0 }
    let collectionsData = { collections: [] as Awaited<ReturnType<typeof getPublicCollections>>['collections'], total: 0 }
    let eventsData: Awaited<ReturnType<typeof getUpcomingEvents>> = []
    let featuredResult: Awaited<ReturnType<typeof getFeaturedPosts>> = []
    let postsResult = { posts: [] as Awaited<ReturnType<typeof getPublishedBlogPosts>>['posts'], total: 0, hasMore: false }

    try {
        const [crawlsRes, collectionsRes, eventsRes, featuredRes, postsRes] = await Promise.all([
            getPublicCafeCrawls(1, 12, "recent"),
            getPublicCollections(1, 12, "recent"),
            getUpcomingEvents(12),
            blogsPage === 1 ? getFeaturedPosts(3) : Promise.resolve([]),
            getPublishedBlogPosts({ page: blogsPage, pageSize: 12 }),
        ])
        crawlsData = crawlsRes
        collectionsData = collectionsRes
        eventsData = eventsRes
        featuredResult = featuredRes
        postsResult = postsRes
    } catch (error) {
        console.error("Failed to fetch community data:", error)
    }

    return (
        <Suspense fallback={<CommunityPageSkeleton />}>
            <CommunityPage
                initialTab={initialTab}
                initialCrawls={crawlsData.crawls}
                initialCrawlsTotal={crawlsData.total}
                initialCollections={collectionsData.collections}
                initialCollectionsTotal={collectionsData.total}
                initialEvents={eventsData}
                initialFeaturedPosts={featuredResult}
                initialPosts={postsResult.posts}
                initialPostsTotal={postsResult.total}
                initialPostsHasMore={postsResult.hasMore}
                initialPostsPage={blogsPage}
            />
        </Suspense>
    )
}

function CommunityPageSkeleton() {
    return (
        <div className='min-h-screen w-full bg-background animate-pulse'>
            <div className='max-w-7xl mx-auto px-6 py-8'>
                <div className='h-12 w-64 bg-secondary/20 rounded-lg mb-8' />
                <div className='grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'>
                    {[...Array(6)].map((_, i) => (
                        <div
                            key={i}
                            className='h-48 bg-secondary/20 rounded-xl'
                        />
                    ))}
                </div>
            </div>
        </div>
    )
}
