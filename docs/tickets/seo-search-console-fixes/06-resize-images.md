# 06: Resize images

**What to build:** Cafe photos are delivered at screen size, and every other image that displays today still displays.

**Type:** perf

**Blocked by:** None (can start immediately)

**Group:** solo

**Stage:** 1

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`. Existing: `next.config.ts` image settings; `UserAvatar` in `components/ui/UserAvatar.tsx`.

**Seams:** a local production build (catches optimizer responses and broken sources; misses production CDN).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/166
**Tracker state:** done
**Status:** done

- [x] [inspect] After a production build, `/_next/image` returns 200 with a resized image for a `cdn.grounds.ph` photo at a mobile width; the report states source and served byte sizes
- [x] [test] Images from provider avatars, sponsor logos, user-pasted URLs and local previews are rendered unoptimized and do not go through `/_next/image`
- [x] [inspect] Every `next/image` call site is listed with its source kind and whether it is optimized
- [x] [inspect] A signed-in avatar from Google or Discord, a blog image and a submit-form preview display in the running build
- [x] [inspect] Screenshots of home, `/cafes` and a cafe page show no layout change

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
