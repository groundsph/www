import { Metadata } from "next"
import Link from "next/link"
import { Coffee } from "lucide-react"
import { db } from "@/db"
import { cafes, cafeMenuItems } from "@/db/schema"
import { eq, and, asc } from "drizzle-orm"
import { notFound } from "next/navigation"
import { getCafeThumbnailUrl } from "@/utils/extras"
import { buildBreadcrumbList } from "@/utils/seo/breadcrumbs"
import {
    buildCafeMenuJsonLd,
    buildMenuMetadata,
} from "@/utils/seo/cafe-seo"
import { publicCafeConditions } from "@/utils/filters"
import MenuContent from "@/components/menu/MenuContent"
import { getMyDietaryAllergens } from "@/app/api/actions/profile"

interface MenuPageProps {
    params: Promise<{ slug: string }>
    searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

// Generate metadata for SEO
export async function generateMetadata({
    params,
}: MenuPageProps): Promise<Metadata> {
    const { slug } = await params

    const cafeResult = await db
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            description: cafes.description,
            thumbnail: cafes.thumbnail,
            city: cafes.cityMunicipality,
            province: cafes.province,
            isTest: cafes.isTest,
        })
        .from(cafes)
        .where(and(eq(cafes.slug, slug), ...publicCafeConditions()))
        .limit(1)

    const cafe = cafeResult[0]

    if (!cafe) {
        return { title: "Menu Not Found" }
    }

    // An empty menu is thin content; these pages are noindexed until items
    // arrive. Test cafes are never indexed.
    const anyItem = await db
        .select({ id: cafeMenuItems.id })
        .from(cafeMenuItems)
        .where(
            and(
                eq(cafeMenuItems.cafeId, cafe.id),
                eq(cafeMenuItems.isAvailable, true),
            ),
        )
        .limit(1)

    const thumbnailUrl =
        cafe.thumbnail && cafe.thumbnail !== "placeholder"
            ? getCafeThumbnailUrl(cafe.thumbnail)
            : undefined

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://grounds.ph"

    return buildMenuMetadata({
        cafe,
        hasItems: anyItem.length > 0 && !cafe.isTest,
        siteUrl,
        thumbnailUrl,
    })
}

export default async function MenuPage({ params, searchParams }: MenuPageProps) {
    const { slug } = await params
    const { item: highlightItemId } = await searchParams

    // Fetch cafe
    const cafeResult = await db
        .select({
            id: cafes.id,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            addressDisplay: cafes.addressDisplay,
        })
        .from(cafes)
        .where(and(eq(cafes.slug, slug), ...publicCafeConditions()))
        .limit(1)

    const cafe = cafeResult[0]

    if (!cafe) {
        notFound()
    }

    // Fetch menu items with all metadata fields
    const menuItems = await db
        .select({
            id: cafeMenuItems.id,
            name: cafeMenuItems.name,
            description: cafeMenuItems.description,
            price: cafeMenuItems.price,
            category: cafeMenuItems.category,
            imageUrl: cafeMenuItems.imageUrl,
            isAvailable: cafeMenuItems.isAvailable,
            isSignature: cafeMenuItems.isSignature,
            isShowcased: cafeMenuItems.isShowcased,
            isFood: cafeMenuItems.isFood,
            isHot: cafeMenuItems.isHot,
            isCold: cafeMenuItems.isCold,
            calories: cafeMenuItems.calories,
            isVegan: cafeMenuItems.isVegan,
            isVegetarian: cafeMenuItems.isVegetarian,
            allergens: cafeMenuItems.allergens,
            sizeOptions: cafeMenuItems.sizeOptions,
            communitySubmitted: cafeMenuItems.communitySubmitted,
            sortOrder: cafeMenuItems.sortOrder,
        })
        .from(cafeMenuItems)
        .where(
            and(
                eq(cafeMenuItems.cafeId, cafe.id),
                eq(cafeMenuItems.isAvailable, true)
            )
        )
        .orderBy(asc(cafeMenuItems.sortOrder))

    // Group items by category
    const categories = [...new Set(menuItems.map((item) => item.category))]

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://grounds.ph"
    const userAllergens = await getMyDietaryAllergens()

    // Build BreadcrumbList JSON-LD
    const breadcrumbs = buildBreadcrumbList([
        { name: "GroundsPH", url: siteUrl },
        { name: "Cafes", url: `${siteUrl}/cafes` },
        { name: cafe.name, url: `${siteUrl}/cafes/${cafe.slug}` },
        { name: "Menu", url: `${siteUrl}/cafes/${cafe.slug}/menu` },
    ])

    // Build Menu JSON-LD, grouped by the cafe's real categories (food included)
    const menuJsonLd = buildCafeMenuJsonLd(
        { name: cafe.name, slug: cafe.slug },
        menuItems ?? [],
        siteUrl,
    )

    return (
        <div className='min-h-screen bg-background w-full'>
            {/* JSON-LD Structured Data */}
            <script
                type='application/ld+json'
                dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }}
            />
            <script
                type='application/ld+json'
                dangerouslySetInnerHTML={{ __html: JSON.stringify(menuJsonLd) }}
            />
            {/* Menu Content */}
            <main className='w-full'>
                {!menuItems || menuItems.length === 0 ? (
                    <div className='text-center py-16 text-text/60 px-4'>
                        <Coffee className='w-12 h-12 mx-auto mb-4 opacity-30' />
                        <p className='text-lg font-medium'>No menu items yet</p>
                        <p className='text-sm mt-1'>
                            Check back later for updates
                        </p>
                    </div>
                ) : (
                    <MenuContent
                        menuItems={menuItems.map((item) => ({
                            id: item.id,
                            name: item.name,
                            description: item.description,
                            price: item.price,
                            category: item.category,
                            imageUrl: item.imageUrl,
                            isSignature: item.isSignature,
                            isShowcased: item.isShowcased,
                            isAvailable: item.isAvailable,
                            isFood: item.isFood,
                            isHot: item.isHot,
                            isCold: item.isCold,
                            calories: item.calories,
                            isVegan: item.isVegan,
                            isVegetarian: item.isVegetarian,
                            allergens: item.allergens,
                            sizeOptions: item.sizeOptions,
                            communitySubmitted: item.communitySubmitted,
                        }))}
                        categories={categories}
                        cafeId={cafe.id}
                        cafeName={cafe.name}
                        cafeSlug={cafe.slug}
                        cafeThumbnail={cafe.thumbnail}
                        cafeAddressDisplay={cafe.addressDisplay}
                        highlightItemId={typeof highlightItemId === 'string' ? highlightItemId : undefined}
                        userAllergens={userAllergens}
                    />
                )}
            </main>

            {/* Footer */}
            <footer className='border-t border-text/10'>
                <div className='max-w-2xl mx-auto px-4 py-6 text-center'>
                    <Link
                        href={`/cafes/${slug}`}
                        className='text-sm text-primary hover:underline'
                    >
                        View full cafe details →
                    </Link>
                    <p className='text-xs text-text/40 mt-3'>
                        Powered by{" "}
                        <Link
                            href='/'
                            className='text-primary hover:underline'
                        >
                            GroundsPH
                        </Link>
                    </p>
                </div>
            </footer>
        </div>
    )
}
