export { registerExploreRoutes, type ExploreOptions, type ExploreRouteApp } from "./plugin"
export {
    currentMonthKey,
    formatYearMonthKey,
    getManilaDayOfYear,
    getManilaWeekdayKey,
    getMonthWindow,
    resolveLeaderboardMonth,
    type MonthWindow,
    type YearMonth,
} from "../manila"
export { omitTestCafes, publicCafeWhere, testCafeSql } from "./filters"
export {
    classifyWeather,
    rankMenuItemsForWeather,
    rollMenuPick,
    weatherLabel,
    type RankableMenuItem,
    type WeatherPick,
    type WeatherSummary,
} from "./weather-picks"
export { PHILIPPINES_LOCATIONS } from "./philippines"
export { matchNominatimToLocation } from "./location-matcher"
export {
    getCafeMonthlyLeaderboard,
    getUserMonthlyLeaderboard,
    type UserLeaderboardEntry,
} from "./leaderboard"
export { getNearbyCafes } from "./nearby"
export { getCafesInBounds } from "./map"
export { getDailyFeatured, getLocationFeatured } from "./featured"
export { getHiddenGemStatsBySlug } from "./hidden-gems"
export { getCityLandingCafes } from "./city-listing"
export { getCurrentWeather } from "./weather-service"
export {
    extractCoordsFromGoogleMapsUrl,
    getLocationFromIP,
    reverseGeocodeAndMatch,
} from "./locations-service"
