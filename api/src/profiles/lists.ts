import { defineList, defineSorts } from "../query"

export const reviewsList = defineList({
    sorts: defineSorts({
        newest: { direction: "desc" },
        rating: { direction: "desc" },
    }),
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

export const collectionsList = defineList({
    sorts: defineSorts({
        newest: { direction: "desc" },
        title: { direction: "asc" },
    }),
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

export const crawlsList = defineList({
    sorts: defineSorts({
        newest: { direction: "desc" },
        title: { direction: "asc" },
    }),
    defaultSort: "newest",
    defaultLimit: 20,
    maxLimit: 100,
})

export const visitsList = defineList({
    sorts: defineSorts({
        recent: { direction: "desc" },
        visits: { direction: "desc" },
    }),
    defaultSort: "recent",
    defaultLimit: 50,
    maxLimit: 100,
})

export const badgesList = defineList({
    sorts: defineSorts({
        awarded: { direction: "desc" },
    }),
    defaultSort: "awarded",
    defaultLimit: 20,
    maxLimit: 100,
})

export const contributionsList = defineList({
    sorts: defineSorts({
        newest: { direction: "desc" },
        oldest: { direction: "asc" },
    }),
    defaultSort: "newest",
    defaultLimit: 50,
    maxLimit: 100,
})

export const followList = defineList({
    sorts: defineSorts({
        recent: { direction: "desc" },
        oldest: { direction: "asc" },
    }),
    defaultSort: "recent",
    defaultLimit: 50,
    maxLimit: 100,
})
