import {
    pgTable,
    uuid,
    text,
    timestamp,
    boolean,
    real,
    integer,
    jsonb,
    uniqueIndex,
    index,
    customType,
    doublePrecision,
    bigint,
} from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"

import * as enums from "./enums"
import { user } from "./auth"

import { chatRateLimits } from "./chat-rate-limit"
import { featureFlags } from "./feature-flags"

export { chatRateLimits, featureFlags }
export { chatConversations, chatMessages, chatFeedback } from "./chat"
export { menuItemSuggestions } from "./menu-suggestions"

// Custom tsvector type for full-text search columns
const tsvector = customType<{ data: string }>({
    dataType() {
        return "tsvector"
    },
})

// ============================================================================
// USER RELATED TABLES
// ============================================================================

export const profiles = pgTable("profiles", {
    id: uuid("id").primaryKey(),
    username: text("username").notNull().unique(),
    displayName: text("display_name").notNull(),
    avatarUrl: text("avatar_url"),
    bio: text("bio"),
    role: enums.userRoleEnum("role").default("user"),
    isSupporter: boolean("is_supporter").default(false),
    supportSince: timestamp("support_since", { withTimezone: true }),
    supporterExpiresAt: timestamp("supporter_expires_at", { withTimezone: true }),
    totalContribution: real("total_contribution").default(0),
    profileCompleted: boolean("profile_completed").default(false),
    isPrivate: boolean("is_private").default(false),
    passport: jsonb("passport"),
    stats: jsonb("stats"),
    moderatorRegions: text("moderator_regions").array(),
    // Allergen tokens from utils/allergens.ts the person prefers to avoid.
    dietaryAllergens: text("dietary_allergens").array(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

export const avatarDeletionQueue = pgTable("avatar_deletion_queue", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    avatarUrl: text("avatar_url").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

// ============================================================================
// BADGE TABLES
// ============================================================================

export const badgeDefinitions = pgTable("badge_definitions", {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    imageUrl: text("image_url").notNull(),
    category: enums.badgeCategoryEnum("category").notNull(),
    rarity: enums.badgeRarityEnum("rarity").notNull(),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const userBadges = pgTable("user_badges", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    badgeId: uuid("badge_id")
        .notNull()
        .references(() => badgeDefinitions.id, { onDelete: "cascade" }),
    awardedAt: timestamp("awarded_at", { withTimezone: true }).defaultNow(),
    evidenceUrl: text("evidence_url"),
}, (t) => ({
    userIdBadgeIdIdx: uniqueIndex("user_badges_user_id_badge_id_unique").on(t.userId, t.badgeId),
}))

// ============================================================================
// CAFE TABLES
// ============================================================================

export const cafes = pgTable(
    "cafes",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        syncId: bigint("sync_id", { mode: "number" }).generatedByDefaultAsIdentity(),
        name: text("name").notNull(),
        slug: text("slug").notNull().unique(),
        description: text("description"),
        thumbnail: text("thumbnail"),
        gallery: text("gallery").array(),
        addressDisplay: text("address_display").notNull(),
        area: text("area"),
        cityMunicipality: text("city_municipality").notNull(),
        province: text("province").notNull(),
        region: text("region").notNull(),
        lat: real("lat"),
        lng: real("lng"),
        priceLevel: enums.priceLevelEnum("price_level").notNull(),
        coffeeStyle: enums.coffeeStyleEnum("coffee_style"),
        roaster: text("roaster"),
        brewMethods: text("brew_methods").array(),
        specialty: text("specialty").array(),
        milkOptions: text("milk_options").array(),
        tags: text("tags").array(),
        operatingHours: jsonb("operating_hours"),
        socials: jsonb("socials"),
        phone: text("phone"),
        email: text("email"),
        websiteUrl: text("website_url"),
        paymentMethods: text("payment_methods"),
        hasWifi: boolean("has_wifi"),
        hasSmoking: boolean("has_smoking"),
        hasSockets: boolean("has_sockets"),
        hasAircon: boolean("has_aircon"),
        hasParking: boolean("has_parking"),
        hasOutdoorSeating: boolean("has_outdoor_seating"),
        hasIndoorSeating: boolean("has_indoor_seating"),
        hasRestroom: boolean("has_restroom"),
        hasBidet: boolean("has_bidet"),
        hasNonDairy: boolean("has_non_dairy"),
        hasDecaf: boolean("has_decaf"),
        isPetFriendly: boolean("is_pet_friendly"),
        isWorkFriendly: boolean("is_work_friendly"),
        servesFood: boolean("serves_food"),
        isActive: boolean("is_active").default(true),
        isPublished: boolean("is_published").default(true),
        isVerified: boolean("is_verified").default(false),
        isClaimed: boolean("is_claimed").default(false),
        isHiddenGem: boolean("is_hidden_gem").default(false),
        hiddenGemSince: timestamp("hidden_gem_since", { withTimezone: true }),
        hiddenGemLastEvaluatedPeriod: text("hidden_gem_last_evaluated_period"), // e.g., "2026-01"
        hiddenGemGraduatedAt: timestamp("hidden_gem_graduated_at", { withTimezone: true }),
        isChain: boolean("is_chain").default(false),
        strawType: text("straw_type"),
        strawTypeOther: text("straw_type_other"),
        isHalalCertified: boolean("is_halal_certified"),
        findingHint: text("finding_hint"),
        badgeStampUrl: text("badge_stamp_url"),
        ownerIds: uuid("owner_ids").array(),
        contributorId: uuid("contributor_id").references(() => user.id, { onDelete: "set null" }),
        featuredUntil: timestamp("featured_until", { withTimezone: true }),
        isTest: boolean("is_test").default(false).notNull(),
        searchVector: tsvector("search_vector"),
        isMallCafe: boolean("is_mall_cafe").default(false),
        mallVerificationStatus: enums.mallVerificationStatusEnum("mall_verification_status").default("pending"),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
    },
    (table) => ({
        slugIdx: uniqueIndex("cafes_slug_idx").on(table.slug),
    })
)

export const cafeRatingStats = pgTable("cafe_rating_stats", {
    cafeId: uuid("cafe_id")
        .primaryKey()
        .references(() => cafes.id, { onDelete: "cascade" }),
    averageRating: real("average_rating"),
    totalReviews: integer("total_reviews").default(0),
    ratingDistribution: jsonb("rating_distribution"),
    lastUpdated: timestamp("last_updated", { withTimezone: true }).defaultNow(),
})

export const cafeMenuItems = pgTable("cafe_menu_items", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    category: text("category").notNull(),
    price: real("price").notNull(),
    imageUrl: text("image_url"),
    isAvailable: boolean("is_available").default(true),
    isSignature: boolean("is_signature").default(false),
    // Owner-picked showcase item: leads the cafe page preview and weights the
    // Surprise Me roll above signatures (setMenuShowcase semantics live in the
    // menu actions — only one item per cafe should carry this).
    isShowcased: boolean("is_showcased").default(false),
    isFood: boolean("is_food").default(false),
    isHot: boolean("is_hot").default(false),
    isCold: boolean("is_cold").default(false),
    calories: integer("calories"),
    isVegan: boolean("is_vegan").default(false),
    isVegetarian: boolean("is_vegetarian").default(false),
    // Allergen tokens from utils/allergens.ts present in this item. Nullable so
    // "not declared" never reads as "none".
    allergens: text("allergens").array(),
    sizeOptions: jsonb("size_options").$type<Array<{ label: string; price: number }>>(),
    lastUpdatedBy: uuid("last_updated_by").references(() => user.id),
    communitySubmitted: boolean("community_submitted").default(false),
    sortOrder: integer("sort_order").default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

export const cafeStories = pgTable("cafe_stories", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

export const cafePageViews = pgTable("cafe_page_views", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    visitorId: text("visitor_id"),
    viewedAt: timestamp("viewed_at", { withTimezone: true }).defaultNow(),
    referrer: text("referrer"),
    deviceType: text("device_type"),
    country: text("country"),
})

// User visits to cafes (check-in system)
// Tracks each visit with timestamp, allows multiple visits per cafe (one per day max)
// Companions: array of user IDs who joined this check-in (group check-ins)
export const cafeVisits = pgTable("cafe_visits", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    visitedAt: timestamp("visited_at", { withTimezone: true }).defaultNow().notNull(),
    companions: uuid("companions").array(), // Array of user IDs who joined this check-in
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
    // One visit per person per cafe per Manila day. A Visit is a day out, not a
    // tap, so the second check-in of the day is the same visit — which is what
    // every count and leaderboard already assumes. Enforced here as well as in
    // `recordVisit` because application-level only is how it drifted.
    //
    // Note: revisits are deliberately not modelled yet. If same-day revisits are
    // ever wanted, this index is the thing to change.
    oneVisitPerManilaDayIdx: uniqueIndex("cafe_visits_one_per_manila_day_idx").on(
        t.userId,
        t.cafeId,
        // AT TIME ZONE with a literal zone is IMMUTABLE, which is what Postgres
        // requires of an index expression. `+ interval '8 hours'` looks
        // equivalent but is only STABLE (the later cast reads the session
        // TimeZone), so it cannot be indexed.
        sql`((${t.visitedAt} AT TIME ZONE 'Asia/Manila')::date)`
    ),
}))

export const cafeClaims = pgTable("cafe_claims", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    proofText: text("proof_text").notNull(),
    proofDocumentUrl: text("proof_document_url"),
    /** Every proof the submitter attached; proofDocumentUrl stays the primary. */
    proofDocumentUrls: jsonb("proof_document_urls").$type<string[]>(),
    status: text("status").default("pending"),
    adminNotes: text("admin_notes"),
    reviewedBy: uuid("reviewed_by").references(() => user.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const cafeEditSuggestions = pgTable("cafe_edit_suggestions", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    suggestedChanges: jsonb("suggested_changes").notNull(),
    suggestedImages: jsonb("suggested_images"),
    status: text("status").default("pending"),
    adminNotes: text("admin_notes"),
    reviewedBy: uuid("reviewed_by").references(() => user.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

// ============================================================================
// REVIEW TABLES
// ============================================================================

export const reviews = pgTable("reviews", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    comment: text("comment").notNull(),
    images: text("images").array(),
    status: enums.reviewStatusEnum("status").default("published"),
    isEdited: boolean("is_edited").default(false),
    isVerifiedVisit: boolean("is_verified_visit").default(false),
    isPinnedByOwner: boolean("is_pinned_by_owner").default(false),
    pinnedAt: timestamp("pinned_at", { withTimezone: true }),
    likesCount: integer("likes_count").default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

export const reviewInteractions = pgTable("review_interactions", {
    id: uuid("id").primaryKey().defaultRandom(),
    reviewId: uuid("review_id")
        .notNull()
        .references(() => reviews.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    interactionType: enums.interactionTypeEnum("interaction_type").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const ownerReviewResponses = pgTable("owner_review_responses", {
    id: uuid("id").primaryKey().defaultRandom(),
    reviewId: uuid("review_id")
        .notNull()
        .unique()
        .references(() => reviews.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    response: text("response").notNull(),
    isEdited: boolean("is_edited").default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

// ============================================================================
// BLOG TABLES
// ============================================================================

export const blogPosts = pgTable(
    "blog_posts",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        authorId: uuid("author_id")
            .notNull()
            .references(() => user.id),
        cafeId: uuid("cafe_id").references(() => cafes.id, { onDelete: "set null" }),
        title: text("title").notNull(),
        slug: text("slug").notNull().unique(),
        content: text("content").notNull(),
        /**
         * Ordered block-based body (see utils/types/blog-blocks.ts).
         * `content` above is kept as a derived markdown projection of the
         * textual blocks for search, RSS, SEO and legacy renderers.
         */
        blocks: jsonb("blocks"),
        excerpt: text("excerpt"),
        coverImage: text("cover_image"),
        category: enums.blogCategoryEnum("category").default("news"),
        status: enums.blogStatusEnum("status").default("draft"),
        llmReview: jsonb("llm_review"),
        rejectionReason: text("rejection_reason"),
        rejectedBy: uuid("rejected_by").references(() => user.id),
        rejectedAt: timestamp("rejected_at", { withTimezone: true }),
        tags: text("tags").array(),
        images: text("images").array(),
        taggedCafeIds: uuid("tagged_cafe_ids").array(),
        crawlId: uuid("crawl_id").references(() => cafeCrawls.id, { onDelete: "set null" }),
        featured: boolean("featured").default(false),
        viewsCount: integer("views_count").default(0),
        searchVector: tsvector("search_vector"),
        publishedAt: timestamp("published_at", { withTimezone: true }),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
    },
    (table) => ({
        slugIdx: uniqueIndex("blog_posts_slug_idx").on(table.slug),
    })
)

export const blogReports = pgTable("blog_reports", {
    id: uuid("id").primaryKey().defaultRandom(),
    blogPostId: uuid("blog_post_id")
        .notNull()
        .references(() => blogPosts.id, { onDelete: "cascade" }),
    reporterId: uuid("reporter_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    details: text("details"),
    status: text("status").default("pending"),
    adminNotes: text("admin_notes"),
    reviewedBy: uuid("reviewed_by").references(() => user.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const notifications = pgTable("notifications", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // "blog_approved", "blog_rejected", etc.
    title: text("title").notNull(),
    message: text("message").notNull(),
    data: jsonb("data"), // Additional context (postId, reason, etc.)
    read: boolean("read").default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
    userIdIdx: index("notifications_userId_idx").on(table.userId),
}))

// ============================================================================
// EVENT TABLE
// ============================================================================

export const events = pgTable("events", {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description"),
    imageUrl: text("image_url"),
    startDate: timestamp("start_date", { withTimezone: true }).notNull(),
    endDate: timestamp("end_date", { withTimezone: true }),
    locationName: text("location_name"),
    address: text("address"),
    city: text("city"),
    province: text("province"),
    region: text("region"),
    isNational: boolean("is_national").default(false),
    ticketLink: text("ticket_link"),
    status: enums.eventStatusEnum("status").default("draft"),
    cafeId: uuid("cafe_id").references(() => cafes.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

// ============================================================================
// FEATURED TABLES
// ============================================================================

export const featuredSchedules = pgTable("featured_schedules", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    slotType: enums.slotTypeEnum("slot_type").notNull(),
    startDate: timestamp("start_date", { withTimezone: true }).notNull(),
    endDate: timestamp("end_date", { withTimezone: true }).notNull(),
    priority: integer("priority").default(0),
    regionContext: text("region_context"),
    customTitle: text("custom_title"),
    customDescription: text("custom_description"),
    customImage: text("custom_image"),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const contributionLogs = pgTable("contribution_logs", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    actionType: enums.contributionActionTypeEnum("action_type").notNull(),
    details: jsonb("details"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

// ============================================================================
// VERIFICATION TABLES
// ============================================================================

export const ownerVerificationRequests = pgTable("owner_verification_requests", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    verificationType: text("verification_type").notNull(),
    proofUrls: text("proof_urls").array(),
    notes: text("notes"),
    status: enums.verificationStatusEnum("status").default("pending"),
    adminNotes: text("admin_notes"),
    reviewedBy: uuid("reviewed_by").references(() => user.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

// ============================================================================
// SUPPORTER TABLES
// ============================================================================

export const supporterSubscriptions = pgTable("supporter_subscriptions", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => user.id, { onDelete: "set null" }),
    kofiTransactionId: text("kofi_transaction_id").notNull().unique(),
    email: text("email").notNull(),
    fromName: text("from_name").notNull(),
    amount: real("amount").notNull(),
    currency: text("currency").default("USD"),
    message: text("message"),
    isSubscription: boolean("is_subscription").default(false),
    isFirstSubscription: boolean("is_first_subscription").default(false),
    tierName: text("tier_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

// ============================================================================
// COLLECTION TABLES
// ============================================================================

export const collections = pgTable(
    "collections",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        title: text("title").notNull(),
        slug: text("slug").notNull().unique(),
        description: text("description"),
        coverImage: text("cover_image"),
        items: jsonb("items").$type<{ cafeId: string; note?: string }[]>().default([]),
        itemCount: integer("item_count").default(0),
        isPublic: boolean("is_public").default(true),
        viewsCount: integer("views_count").default(0),
        likesCount: integer("likes_count").default(0),
        savesCount: integer("saves_count").default(0),
        revision: bigint("revision", { mode: "number" }).notNull().default(1),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
    },
    (table) => ({
        slugIdx: uniqueIndex("collections_slug_idx").on(table.slug),
    })
)

export const collectionLikes = pgTable("collection_likes", {
    id: uuid("id").primaryKey().defaultRandom(),
    collectionId: uuid("collection_id")
        .notNull()
        .references(() => collections.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const collectionSaves = pgTable(
    "collection_saves",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        collectionId: uuid("collection_id")
            .notNull()
            .references(() => collections.id, { onDelete: "cascade" }),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    },
    (t) => ({
        uniqueSaveIdx: uniqueIndex("collection_saves_user_collection_unique").on(t.userId, t.collectionId),
    })
)

// ============================================================================
// REPORTING TABLES
// ============================================================================

export const cafeReports = pgTable("cafe_reports", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(), // "permanently_closed", "does_not_exist", "other"
    details: text("details"),
    status: text("status").default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
    cafeUserUniqueIdx: uniqueIndex("cafe_reports_cafe_user_unique_idx").on(t.cafeId, t.userId),
}))

// ============================================================================
// CAFE CRAWL TABLES
// ============================================================================

export const cafeCrawls = pgTable(
    "cafe_crawls",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        title: text("title").notNull(),
        slug: text("slug").notNull().unique(),
        description: text("description"),
        coverImage: text("cover_image"),
        status: enums.crawlStatusEnum("status").default("draft"),
        isPublic: boolean("is_public").default(true),
        itemCount: integer("item_count").default(0),
        viewsCount: integer("views_count").default(0),
        savesCount: integer("saves_count").default(0),
        likesCount: integer("likes_count").default(0),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
    },
    (table) => ({
        slugIdx: uniqueIndex("cafe_crawls_slug_idx").on(table.slug),
    })
)

export const cafeCrawlItems = pgTable("cafe_crawl_items", {
    id: uuid("id").primaryKey().defaultRandom(),
    crawlId: uuid("crawl_id")
        .notNull()
        .references(() => cafeCrawls.id, { onDelete: "cascade" }),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").default(0),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const cafeCrawlSaves = pgTable(
    "cafe_crawl_saves",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        crawlId: uuid("crawl_id")
            .notNull()
            .references(() => cafeCrawls.id, { onDelete: "cascade" }),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    },
    (t) => ({
        uniqueSaveIdx: uniqueIndex("crawl_saves_user_crawl_unique").on(t.userId, t.crawlId),
    })
)

export const cafeCrawlLikes = pgTable(
    "cafe_crawl_likes",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        crawlId: uuid("crawl_id")
            .notNull()
            .references(() => cafeCrawls.id, { onDelete: "cascade" }),
        userId: uuid("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    },
    (t) => ({
        uniqueLikeIdx: uniqueIndex("crawl_likes_user_crawl_unique").on(t.userId, t.crawlId),
    })
)

export const cafeCrawlReports = pgTable("cafe_crawl_reports", {
    id: uuid("id").primaryKey().defaultRandom(),
    crawlId: uuid("crawl_id")
        .notNull()
        .references(() => cafeCrawls.id, { onDelete: "cascade" }),
    reporterId: uuid("reporter_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    details: text("details"),
    status: text("status").default("pending"),
    adminNotes: text("admin_notes"),
    reviewedBy: uuid("reviewed_by").references(() => user.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

// ============================================================================
// SOCIAL TABLES
// ============================================================================

// User follows for social connections
export const userFollows = pgTable("user_follows", {
    id: uuid("id").primaryKey().defaultRandom(),
    followerId: uuid("follower_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    followingId: uuid("following_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
    // Prevent duplicate follows
    uniqueFollowIdx: uniqueIndex("user_follows_follower_following_unique").on(t.followerId, t.followingId),
}))

// Follow requests for private profiles
export const followRequests = pgTable("follow_requests", {
    id: uuid("id").primaryKey().defaultRandom(),
    requesterId: uuid("requester_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    targetId: uuid("target_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"), // pending, accepted, declined
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
    // Prevent duplicate requests
    uniqueRequestIdx: uniqueIndex("follow_requests_requester_target_unique").on(t.requesterId, t.targetId),
    // Index for querying pending requests for a user
    targetStatusIdx: index("follow_requests_target_status_idx").on(t.targetId, t.status),
}))

// ============================================================================
// SITE SETTINGS TABLE
// ============================================================================

export const siteSettings = pgTable("site_settings", {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    value: text("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

// ============================================================================
// LEADERBOARD SNAPSHOTS TABLE
// ============================================================================

export const monthlyLeaderboardSnapshots = pgTable(
    "monthly_leaderboard_snapshots",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        type: text("type").notNull(), // "user" or "cafe"
        yearMonth: text("year_month").notNull(), // YYYY-MM format
        region: text("region"), // null for global
        userId: uuid("user_id").references(() => user.id, { onDelete: "cascade" }),
        cafeId: uuid("cafe_id").references(() => cafes.id, { onDelete: "cascade" }),
        rank: integer("rank").notNull(),
        score: integer("score").notNull(),
        visitCount: integer("visit_count").default(0),
        /** Distinct cafes visited. A different measure from visitCount. */
        cafesVisited: integer("cafes_visited"),
        reviewCount: integer("review_count").default(0),
        avgRating: doublePrecision("avg_rating"),
        likesReceived: integer("likes_received").default(0),
        photoCount: integer("photo_count").default(0),
        verifiedCount: integer("verified_count").default(0),
        regionDiversity: integer("region_diversity").default(0),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    },
    (t) => ({
        // One row per (type, month, region, subject). The original index included
        // `region`, `user_id` and `cafe_id` raw; PostgreSQL treats NULLs as
        // distinct, so it never fired for global rows (region IS NULL) and both
        // the read path and the cron could insert the same entry twice. COALESCE
        // makes the NULL cases collide the way they were always meant to.
        typeYearMonthIdx: uniqueIndex("mls_type_year_month_idx").on(
            t.type,
            t.yearMonth,
            sql`coalesce(${t.region}, '')`,
            sql`coalesce(${t.userId}::text, '')`,
            sql`coalesce(${t.cafeId}::text, '')`
        ),
    })
)

// ============================================================================
// SYSTEM LOGS TABLE
// ============================================================================

export const systemLogs = pgTable("system_logs", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(), // "create", "update", "delete", "approve", "reject", "role_change"
    entityType: text("entity_type").notNull(), // "cafe", "blog", "event", "user", "featured", "review", "verification", "mall_cafe_verification", "badge"
    entityId: uuid("entity_id").notNull(),
    beforeValue: jsonb("before_value"), // State before change (null for create)
    afterValue: jsonb("after_value"), // State after change (null for delete)
    userAgent: text("user_agent"),
    metadata: jsonb("metadata"), // Additional context (IP optional, reason, etc.)
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
    userIdIdx: index("system_logs_user_id_idx").on(table.userId),
    entityTypeIdx: index("system_logs_entity_type_idx").on(table.entityType),
    createdAtIdx: index("system_logs_created_at_idx").on(table.createdAt),
}))

// ============================================================================
// MALL CAFE VERIFICATIONS TABLE
// ============================================================================

export const mallCafeVerifications = pgTable("mall_cafe_verifications", {
    id: uuid("id").primaryKey().defaultRandom(),
    cafeId: uuid("cafe_id")
        .notNull()
        .references(() => cafes.id, { onDelete: "cascade" }),
    submittedBy: uuid("submitted_by")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    verificationType: text("verification_type").notNull(), // "owner", "contributor"
    proofDocumentUrl: text("proof_document_url"),
    /** Every proof the submitter attached; proofDocumentUrl stays the primary. */
    proofDocumentUrls: jsonb("proof_document_urls").$type<string[]>(),
    contractStartDate: timestamp("contract_start_date", { withTimezone: true }),
    contractEndDate: timestamp("contract_end_date", { withTimezone: true }),
    linkedBranchId: uuid("linked_branch_id").references(() => cafes.id, { onDelete: "set null" }),
    notes: text("notes"),
    status: enums.mallVerificationStatusEnum("status").default("pending"),
    reviewedBy: uuid("reviewed_by").references(() => user.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    adminNotes: text("admin_notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
    cafeIdIdx: index("mall_cafe_verifications_cafe_id_idx").on(table.cafeId),
    statusIdx: index("mall_cafe_verifications_status_idx").on(table.status),
    submittedByIdx: index("mall_cafe_verifications_submitted_by_idx").on(table.submittedBy),
}))
