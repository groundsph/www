import { Elysia } from "elysia"
import { registerCafeRoutes } from "./plugin"

export function cafesPlugin() {
    const plugin = new Elysia({ name: "grounds-cafes" })
    registerCafeRoutes(plugin)
    return plugin
}

export { registerCafeRoutes } from "./plugin"
export { cafeOwnerPlugin, type CafeOwnerOptions } from "./owner-plugin"
export {
    CAFE_BULK_MAX_IDENTIFIERS,
    CAFE_DETAIL_INCLUDES,
    CAFE_LIST,
    countCafes,
    getCafeContributionsForDetail,
    getCafeDetailBySlug,
    getCafeMenuItemsForDetail,
    getCafeReviewsForDetail,
    getCafeStoryByCafeId,
    getCafeVisitsForDetail,
    getCafesBulk,
    listCafes,
    type CafeDetail,
    type CafeDetailInclude,
    type CafeListItem,
} from "./repository"
export {
    CAFE_CONTRIBUTIONS_DEFAULT_LIMIT,
    CAFE_CONTRIBUTIONS_MAX_LIMIT,
    CAFE_REPORT_HIDE_THRESHOLD,
    CAFE_REPORT_RATE_LIMIT,
    CAFE_REPORT_REASONS,
    CAFE_REVIEW_LIST,
    getCafeCollectionsForViewer,
    getCafeContributionsBySlug,
    getCafeMenuBySlug,
    getCafeStoryBySlug,
    getCafeVisitsBySlug,
    listCafeReviewsBySlug,
    parseContributionsLimit,
    requireVisibleCafeBySlug,
    resolveVisibleCafeBySlug,
    submitCafeReport,
    type CafeReportReason,
    type SubmitCafeReportInput,
    type SubmitCafeReportResult,
    type VisibleCafeRef,
} from "./subresources"
export {
    COFFEE_STYLES,
    PRICE_LEVELS,
    parseCafeListFilters,
    parsePaymentMethodFilter,
    type CafeListFilters,
    type CoffeeStyleValue,
    type PriceLevelValue,
} from "./filters"
