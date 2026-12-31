# 15: Checkpoint: final release

**What to build:** Stage 2 is reviewed, merged, deployed and verified on grounds.ph.

**Type:** infra

**Blocked by:** 12, 14

**Group:** solo

**Stage:** 2

**Checkpoint:** none

**Release steps:** 1. PR to `prod` on Gitea, squash-merge. 2. `git push github prod`. 3. Confirm Dokploy built the website. 4. Run the live checks.

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, root `AGENTS.md` (Remotes & deploys).

**Seams:** the live site.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/176
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [inspect] The stage passes review, root tests in both time zones, lint, build and the API checks
- [ ] [inspect] Live, without cookies: `/cafes` has cafe and city links, a city page has cards, `/sitemap.xml` has no duplicate city, and the CDO variant redirects
- [ ] [inspect] Live in a browser: a finder search calls `api.grounds.ph` directly with no CORS error

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
