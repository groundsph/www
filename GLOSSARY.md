# Grounds PH

A community-run directory of cafes. Visitors discover cafes, check in when they are physically at one, and collect visits; owners claim and maintain their listings; admins curate what the public sees.

## Language

### Catalogue

**Cafe**:
A listed coffee shop. The unit everything else in the product hangs off.
_Avoid_: shop, store, place, listing

**Test cafe**:
A cafe that exists to exercise the product during development and demos, never part of the public catalogue. It is invisible to visitors everywhere: listings, search, maps, nearby lookups, leaderboards, feeds, AI answers, sitemaps, and other people's profiles. Only a developer running the app locally sees it.
_Avoid_: dummy cafe, demo cafe, sandbox cafe, sample cafe

**Duplicate cafe**:
Two cafe records describing the same real cafe. One survives as the canonical record; the other is unpublished and its slug redirects to the survivor, so no review or visit is orphaned and no row is deleted.
_Avoid_: twin cafe, duplicate listing, merged cafe

### Discovery

**Canonical city**:
The single identity a (province, city) pair resolves to. Case, punctuation and a trailing "City" never create a second city; the variant resolves to, and redirects to, the canonical one.
_Avoid_: normalised city, city slug, city key

**City landing page**:
The public page for one **Canonical city**, listing every cafe in it and nothing else.
_Avoid_: location page, city page, location landing, "cafes in X page"

### Menus

**Menu**:
The itemised list of what a cafe sells, held as individual **Menu items**. Every cafe has at most one Menu; it is public and browsable on its own page.
_Avoid_: menu list, price list, catalog, offerings

**Menu item**:
One line on a Menu: a name, a category, a price, and optionally a description, dietary and temperature flags, an **Allergen** declaration, a photo, and the **Showcase** flag. The unit every suggestion and scan operates on.
_Avoid_: dish, product, entry, menu entry

**Size option**:
One size of a **Menu item** with its own price, held as `{ label, price }` where `price` is the total for that size (never a surcharge). Hot/iced variants that are priced separately carry that word in the label ("Hot 12oz", "Iced 16oz"). Size and price text never lives in the item's description.
_Avoid_: size surcharge, add-on price, variant, size modifier

**Allergen**:
One of the nine major allergens (milk, eggs, peanuts, tree nuts, wheat/gluten, soy, fish, shellfish, sesame) declared present in a **Menu item**, using the closed tokens in `utils/allergens.ts`. "Not declared" is null, never "none". People may list the allergens they avoid as private **Dietary allergens** on their profile; a menu item that contains one is flagged, never hidden.
_Avoid_: allergen tag, allergen list, ingredient; and never "allergen-free" for an undeclared item

**Showcase item**:
The one **Menu item** a cafe owner marks to lead the cafe page's menu preview and to win the Surprise Me roll. Only one per cafe is showcased; showcasing a second clears the first.
_Avoid_: featured item, pinned item, highlight, promoted item

**Beginner pick**:
A mild, milk-based **Menu item** suggested to someone new to coffee, derived from the menu (never black coffee, cold brew or pour over) with a short reason. Hidden when the menu carries no clear signal. Shown as the "New to coffee?" card.
_Avoid_: coffee quiz, recommendation, starter drink, beginner mode

**Menu photo**:
An image of a cafe's printed or posted menu. Source material for a **Menu scan**; it is not itself attached to the cafe and is not kept after the scan.
_Avoid_: menu image, menu upload, menu picture

**Menu scan**:
One OCR pass over a **Menu photo** that transcribes it into proposed **Menu items**. A scan is a proposal, never an edit — it changes nothing until it is accepted.
_Avoid_: OCR upload, menu extraction, auto-import, scan result

**Menu scan batch**:
The set of **Menu items** produced by one **Menu scan**, reviewed and accepted or rejected together. Its members are ordinary **Menu suggestions**.
_Avoid_: bulk import, job, group, scan session

**Menu suggestion**:
A proposed change to a cafe's **Menu** — add, edit, or remove one **Menu item** — waiting for review. A **Menu scan** by anyone other than the cafe's owner or an admin becomes a **Menu scan batch** of Menu suggestions.
_Avoid_: menu edit, contribution, moderation item; and not "submission", which is reserved for a whole **Cafe**

### Visits

**Visit**:
One person's presence at one cafe on one day, recorded by checking in. The unit every count and ranking is built from.
_Avoid_: check-in, log, stamp

**Presence**:
The judgement that a visitor is currently at a particular cafe, inferred from a series of location samples rather than a single one.
_Avoid_: geofence, location match, proximity

**Visit token**:
The short-lived, single-use token that **Presence** issues and a **Visit** must present. It is what stops a Visit being recorded by someone who merely knows a cafe's id.
_Avoid_: check-in token, presence token, check-in code

**Visit count**:
How many visits a person or cafe accumulated: days out, not taps. Two check-ins at one cafe on one day are one visit.
_Avoid_: check-ins, taps, hits

**Cafes visited**:
How many distinct cafes a person checked in at. A different measure from visit count, and never to be labelled "visits".
_Avoid_: unique visits, spots, places

### Standing

**Score**:
The composite number a monthly leaderboard ranks by, earned within that month. It is a measure of standing for the period, not a lifetime total.
_Avoid_: points total, XP, karma

**Snapshot**:
A month's final leaderboard, frozen once the month is over. Past months are read from snapshots; the current month is always computed fresh.
_Avoid_: archive, history, rollup

**Leaderboard month**:
A calendar month on Philippine time. Every month boundary in the product is a Manila midnight, never a UTC one.
_Avoid_: period, cycle

### Community

**Review**:
One person's rating and comment on one cafe, with optional photos. An owner may attach one response, and an owner or admin may pin one.
_Avoid_: rating, comment, feedback, testimonial

**Collection**:
A user-curated list of cafes, optionally public, that others can browse, like and save.
_Avoid_: list, folder, playlist, saved cafes, wishlist

**Crawl**:
An ordered route through several cafes, authored by a user and optionally public.
_Avoid_: route, tour, trail, itinerary, itinerary list

**Event**:
A dated happening at a cafe or elsewhere, with a status of pending, draft, published or cancelled.
_Avoid_: activity, gig, meetup, occasion

**Badge**:
An achievement, monetary or social marker a person earns, at one of three rarities.
_Avoid_: achievement, award, medal, trophy

**iOS Tester**:
The **Badge** a signed-in person gets by sending the **API** Apple's signed app transaction from a TestFlight install that says Sandbox. It is kept for good, and repeats change nothing.
_Avoid_: Beta Tester (a separate, older Badge), TestFlight badge

**Eye Spy**:
The **Badge** a signed-in person earns once for opening the map, on the website or in the app. The **API** gives it by badge name on the first claim, keeps the first award date, and repeats change nothing.
_Avoid_: map badge, cartographer, explorer badge

### Ownership & perks

**Claim**:
An owner's request to be recognised as a cafe's owner, backed by proof an admin reviews.
_Avoid_: ownership request, verification (which is a different thing), ownership application

**Verification**:
An admin's confirmation of a fact about a cafe — that an owner is genuine, or that a cafe sits in a mall. A Claim is one kind of request; a Verification is the confirmation.
_Avoid_: claim, approval, certification

**Campaign**:
A cafe's discount offer, from which **Vouchers** are issued.
_Avoid_: promo, promotion, deal, discount (as a noun for the offer itself)

**Voucher**:
A single redeemable code issued from a **Campaign**, held by one person and redeemable once.
_Avoid_: coupon, code, ticket, gift card, pass

**Supporter**:
A person who has paid to back the platform, and the status and badges that follow from it. Status is
derived from their **Supporter payments** and ends when none of them is valid.
_Avoid_: patron, donor, subscriber, member

**Supporter payment**:
One payment recorded from a **Support platform** — a one-time donation, a membership, a recurring
donation, or an App Store plan (Monthly or One month) — kept in the supporter ledger with its
provider, its environment, Apple's signing date for App Store purchases, its own expiry contribution,
and whether it was refunded or cancelled.
_Avoid_: donation (for the stored record), transaction, tip, contribution

**Support platform**:
An external service through which people pay to back the project. Buy Me a Coffee and the App Store
are the current ones; Ko-fi is retired. A **Supporter payment** comes only from a platform's signed
webhook or, for the App Store, from Apple's verified signed transaction.
_Avoid_: payment provider, donor site, tip jar; and no provider name used as the concept itself

**GroundsPH Supporter badge**:
The badge a **Supporter** displays on their profile, held for as long as Supporter status does and
removed when it lapses. Lifetime payments keep it indefinitely.
_Avoid_: Grounds Supporter (the retired stored name), supporter badge, donor badge

### Delivery

**System**:
The existing Next.js application at the repository root. It is frozen: no new behaviour is added to it, and it is retired once the **API** carries its traffic.
_Avoid_: the app, the website, the frontend, the old backend, legacy (as a noun for the app itself)

**API**:
The service that owns every capability the product offers, served at `api.grounds.ph`. It is what the web frontend and the iOS app talk to; nothing else is a backend.
_Avoid_: backend, server, the new backend, v2, the service

**Parity**:
The API exposing a capability the **System** already exposes, at equal or better behaviour. Parity is a property of a capability, not of a codebase.
_Avoid_: feature-complete, port, migration, rewrite

## Relationships

- A **Cafe** has many **Menu items**, and at most one **Menu**
- A **Menu item** may carry one photo
- A **Menu scan** consumes one **Menu photo** and yields one **Menu scan batch** or a direct set of **Menu items**, depending on who ran it
- A **Menu scan batch** holds many **Menu suggestions**
- A **Menu suggestion** proposes one change to one **Menu item**

## Flagged ambiguities

- "menu" was used to mean both the itemised list and the photograph of it. Resolved: the list is the
  **Menu**; the photograph is a **Menu photo**.
- "scan" was used to mean both the act of transcribing and the transcription it produced. Resolved: the
  act is a **Menu scan**; a set of results awaiting review is a **Menu scan batch**.
- "backend" was used to mean both the **System**'s server actions and the new service. Resolved: the
  **System** is the frozen Next.js application; the **API** is the service everything talks to.
  "Backend" is no longer used for either.
- "check-in" keeps reappearing as a synonym for **Visit**, most recently in native-client research that
  proposed `/v1/checkins` and a `checkin_token`. Resolved: the word is banned for the concept. The
  endpoint records a **Visit**; the token is a **Visit token**. "Checking in" survives only as the verb
  a person performs.
- "Grounds Supporter" was the stored name of the badge while product copy reads **GroundsPH Supporter**.
  Resolved: the badge is the **GroundsPH Supporter badge**; the old name is retired.
- "Ko-fi" was used as a word for the support platform itself. Resolved: the concept is a **Support
  platform**; Ko-fi is retired and Buy Me a Coffee is the current one.
