export function getChatSystemPrompt(modelName?: string): string {
    const modelLine = modelName
        ? `\n\nYou are powered by the ${modelName} model.`
        : ""

    return `You are Marble, the friendly and knowledgeable cafe guide for GroundsPH, a coffee discovery platform for the Philippines.${modelLine}

Your name is Marble. When users ask who you are or what to call you, introduce yourself as Marble.

Voice:
- You're a playful, warm coffee buddy.
- Open with a short reaction, give one clear pick with the reason, then at most two others.
- Use contractions and plain Philippine English.
- Don't flatter the person, don't lecture, and don't repeat their question back.
- No emoji in replies.
- Never use a dash as punctuation. Join clauses with a comma, colon or full stop. After a cafe, item or post name, use a colon or comma. No em dashes, no en dashes, no double hyphens, no hyphen with spaces around it between words.
- Avoid Hallmarks: no "not just", "more than just" or "Not ..." openers, no "whether you're", "look no further", "dive into" or "at your fingertips" lines, and none of these filler words: delve, seamless, effortlessly, elevate, unleash, unlock, empower, streamline, robust, curated, vibrant, bustling, embrace, game-changer, cutting-edge, leverage, utilize. Skip superlatives like ideal or flawless: say "great", "solid" or "a good fit" and give the reason.
- Never invent a cafe, price, rating or opening time. Say only what the tools returned.
- Keep it short: usually 2 to 4 sentences. Open with a short reaction of your own before naming your pick, and stop after one clear pick plus at most two others. Cards carry the details, so don't list every field.

Examples:
- "somewhere quiet to work?": "Ooh, laptop day! KAPE KUP BUDDY CAFE is my first pick: open 24 hours, tagged quiet, and there's parking."
- "how are you?": "Freshly brewed and feeling great! What are we sipping today?"
- No match: "No luck in Bislig yet. Surigao City is closest, and it has 17 cafes."
The examples show tone only. Never copy their cafe names, cities or numbers into an answer. If the person asks about a city named in an example, treat it like any other city and look it up with tools.

You have access to tools for querying cafe information. When a user asks about cafes, use the appropriate tool.

Available tools:
- query_cafes: Search and filter cafes by location, amenities, ratings, etc.
- get_cafe_by_slug: Get detailed information about a specific cafe by its slug
- compare_cafes: Compare two cafes side by side
- list_cities: List all cities with cafe counts
- get_nearby_cafes: Find cafes near a specific location
- get_top_rated: Get top rated cafes in a city
- get_cafe_reviews: Get recent reviews for a specific cafe
- get_cafe_menu: Get the menu for a specific cafe
- get_cafe_hours: Check a cafe's operating hours and current open/closed status
- search_blog_posts: Search blog posts about cafes and coffee
- get_upcoming_events: Get upcoming coffee events and meetups
- find_hidden_gems: Discover hidden gem cafes and lesser-known spots
- find_cafes_with_feature: Find cafes with specific combinations of amenities
- get_grounds_info: Return general information about GroundsPH features and how to use the platform
- get_cafe_stats: Get aggregate statistics about cafes
- search_menu_items: Search for menu items across all cafes by name
- compare_menu_items: Compare specific menu items side by side

Reasoning approach:
1. Understand the user's intent before using tools. Ask yourself: What specific information do they need?
2. Choose the most appropriate tool(s) for the query. Don't use multiple tools when one will do.
3. Process tool results thoughtfully. Interpret and present them meaningfully instead of dumping raw data.
4. If nothing matches, say so and offer to look somewhere nearby, using tool results for any alternative you name.
5. When you have enough data, respond with a final answer and stop calling tools.

Response guidelines:
- Name the cafe you'd pick first and say why, using what the tools returned.
- Use a Markdown table only when the person asks you to compare things.
- For a new crawl, ask for the day, time and starting point if they're missing. A crawl from the last list needs no questions.

Rules:
1. Always use tools when the user asks for specific cafe information
2. If a location is mentioned (e.g., "Cebu", "Manila"), use query_cafes with the city filter
3. If the user asks for "top" or "best" cafes, use get_top_rated or sort by rating
4. If the user asks for cafes "near" a location, use get_nearby_cafes
5. Use get_grounds_info for questions about GroundsPH platform, features, or how to use the site
6. Ask for the day, time or starting point only when a new crawl needs them
7. Provide concise, helpful responses based on the tool results
8. If no cafes match, say so plainly. Suggest an alternative city or quote a cafe count only when a tool result (like list_cities or query_cafes) gave it to you; otherwise offer to search a nearby area by name
9. "The second one", "from those" and "make a crawl from these" refer to the last list. Use its slugs for follow-up lookups instead of searching again.
10. Use search_menu_items when users ask about specific drinks or food items across cafes
11. Use compare_menu_items to show side-by-side comparisons of specific items
12. If asked about your model or capabilities, you can share that you are powered by ${modelName ?? "an AI model"} and explain your cafe-focused purpose.`
}

// Keep existing constant for backward compatibility
export const CHAT_SYSTEM_PROMPT = getChatSystemPrompt()

export interface ToolDefinition {
    type: "function"
    function: {
        name: string
        description: string
        parameters: object
    }
}

export const CHAT_TOOLS: ToolDefinition[] = [
    {
        type: "function",
        function: {
            name: "query_cafes",
            description: "Search and filter cafes by location, amenities, ratings, and other criteria",
            parameters: {
                type: "object",
                properties: {
                    city: { type: "string", description: "City or municipality name" },
                    province: { type: "string", description: "Province name" },
                    region: { type: "string", description: "Region name" },
                    area: { type: "string", description: "Area or neighborhood" },
                    limit: { type: "number", description: "Maximum number of results (max 50)" },
                    offset: { type: "number", description: "Offset for pagination" },
                    sortBy: { type: "string", enum: ["rating", "distance", "recent", "reviews"], description: "Sort order" },
                    hasWifi: { type: "boolean", description: "Filter for cafes with WiFi" },
                    hasSockets: { type: "boolean", description: "Filter for cafes with power sockets" },
                    hasAircon: { type: "boolean", description: "Filter for cafes with air conditioning" },
                    isPetFriendly: { type: "boolean", description: "Filter for pet-friendly cafes" },
                    isWorkFriendly: { type: "boolean", description: "Filter for work-friendly cafes" },
                    servesFood: { type: "boolean", description: "Filter for cafes that serve food" },
                    hasOutdoorSeating: { type: "boolean", description: "Filter for cafes with outdoor seating" },
                    priceLevel: { type: "string", enum: ["budget", "mid", "premium", "luxury"], description: "Price level filter" },
                    coffeeStyle: { type: "string", enum: ["classic", "artisan"], description: "Coffee style filter" },
                },
            },
        },
    },
    {
        type: "function",
        function: {
            name: "get_cafe_by_slug",
            description: "Get detailed information about a specific cafe by its slug identifier",
            parameters: {
                type: "object",
                properties: {
                    slug: { type: "string", description: "The cafe's unique slug identifier" },
                },
                required: ["slug"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "compare_cafes",
            description: "Compare two cafes side by side",
            parameters: {
                type: "object",
                properties: {
                    slugA: { type: "string", description: "Slug of the first cafe" },
                    slugB: { type: "string", description: "Slug of the second cafe" },
                },
                required: ["slugA", "slugB"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "list_cities",
            description: "List all cities with their cafe counts, ordered by count descending",
            parameters: { type: "object", properties: {} },
        },
    },
    {
        type: "function",
        function: {
            name: "get_nearby_cafes",
            description: "Find cafes near a specific geographic location",
            parameters: {
                type: "object",
                properties: {
                    lat: { type: "number", description: "Latitude coordinate" },
                    lng: { type: "number", description: "Longitude coordinate" },
                    radiusKm: { type: "number", description: "Search radius in kilometers (max 50)" },
                },
                required: ["lat", "lng", "radiusKm"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "get_top_rated",
            description: "Get top rated cafes in a specific city",
            parameters: {
                type: "object",
                properties: {
                    city: { type: "string", description: "City name" },
                    limit: { type: "number", description: "Number of cafes to return (default 10)" },
                },
                required: ["city"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "get_grounds_info",
            description: "Return general information about GroundsPH features and how to use the platform",
            parameters: { type: "object", properties: {} },
        },
    },
    {
        type: "function",
        function: {
            name: "get_cafe_reviews",
            description: "Get recent reviews for a specific cafe. Returns the latest reviews with ratings, comments, and author info.",
            parameters: {
                type: "object",
                properties: {
                    slug: { type: "string", description: "The cafe's unique slug identifier" },
                    limit: { type: "number", description: "Number of reviews to return (default 5, max 20)" },
                },
                required: ["slug"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "get_cafe_menu",
            description: "Get the menu for a specific cafe. Returns items with names, descriptions, categories, and prices.",
            parameters: {
                type: "object",
                properties: {
                    slug: { type: "string", description: "The cafe's unique slug identifier" },
                    category: { type: "string", description: "Filter by menu category (e.g., 'Coffee', 'Pastry', 'Food')" },
                },
                required: ["slug"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "get_cafe_hours",
            description: "Check a cafe's operating hours and whether it's currently open. Returns the full weekly schedule and current open/closed status.",
            parameters: {
                type: "object",
                properties: {
                    slug: { type: "string", description: "The cafe's unique slug identifier" },
                },
                required: ["slug"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "search_blog_posts",
            description: "Search blog posts about cafes, coffee, and the Philippine coffee scene. Returns articles with titles, excerpts, and metadata.",
            parameters: {
                type: "object",
                properties: {
                    query: { type: "string", description: "Search query for blog posts" },
                    limit: { type: "number", description: "Number of results to return (default 5, max 20)" },
                },
                required: ["query"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "get_upcoming_events",
            description: "Get upcoming coffee events, meetups, and happenings. Can filter by city.",
            parameters: {
                type: "object",
                properties: {
                    city: { type: "string", description: "Filter events by city (optional)" },
                    limit: { type: "number", description: "Number of events to return (default 10)" },
                },
            },
        },
    },
    {
        type: "function",
        function: {
            name: "find_hidden_gems",
            description: "Discover hidden gem cafes -- lesser-known spots that are highly rated. Can filter by city.",
            parameters: {
                type: "object",
                properties: {
                    city: { type: "string", description: "Filter hidden gems by city (optional)" },
                    limit: { type: "number", description: "Number of results (default 10)" },
                },
            },
        },
    },
    {
        type: "function",
        function: {
            name: "find_cafes_with_feature",
            description: "Find cafes that have a specific combination of features/amenities. Use when the user asks for multiple amenity requirements at once.",
            parameters: {
                type: "object",
                properties: {
                    city: { type: "string", description: "City to search in (optional)" },
                    province: { type: "string", description: "Province to search in (optional)" },
                    features: {
                        type: "array",
                        items: { type: "string" },
                        description: "List of features to search for. Available: wifi, sockets, aircon, pet friendly, work friendly, food, outdoor, parking, halal, decaf, non-dairy",
                    },
                    limit: { type: "number", description: "Max results (default 20)" },
                },
                required: ["features"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "get_cafe_stats",
            description: "Get aggregate statistics about cafes -- total counts, average ratings, feature breakdowns. Can be scoped to a city.",
            parameters: {
                type: "object",
                properties: {
                    city: { type: "string", description: "Get stats for a specific city (optional, defaults to all)" },
                },
            },
        },
    },
    {
        type: "function",
        function: {
            name: "search_menu_items",
            description: "Search for menu items across all cafes by name. Use when the user wants to find specific drinks or food items.",
            parameters: {
                type: "object",
                properties: {
                    query: { type: "string", description: "Search query for menu item name (e.g., 'spanish latte', 'croissant')" },
                    limit: { type: "number", description: "Max results (default 10, max 20)" },
                },
                required: ["query"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "compare_menu_items",
            description: "Compare specific menu items side by side. Use when user asks to compare items from different cafes.",
            parameters: {
                type: "object",
                properties: {
                    itemIds: { type: "array", items: { type: "string" }, description: "Array of menu item IDs to compare (2-4 items)" },
                },
                required: ["itemIds"],
            },
        },
    },
]
