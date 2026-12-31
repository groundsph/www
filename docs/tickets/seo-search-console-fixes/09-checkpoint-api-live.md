# 09: Checkpoint: API live

**What to build:** Stage 1 is reviewed, merged, deployed and confirmed, with the Mimoosa row plan approved before the merge.

**Type:** infra

**Blocked by:** 02, 03, 07, 08

**Group:** solo

**Stage:** 1

**Checkpoint:** human

**Release steps:** 1. Get approval of the Mimoosa row plan. 2. PR to `prod` on Gitea, squash-merge. 3. `git push github prod`. 4. Confirm Dokploy built both services. 5. Run the live checks; the migration applies with the `drizzle-migrations` job (03:00) or a manual run by the user.

**Try this:** Open the Mimoosa Cats Café page and check the address, pin and hours; open both Cagayan de Oro city pages.

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, root `AGENTS.md` (Remotes & deploys).

**Seams:** the live API and site.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/170
**Tracker state:** done
**Status:** done

- [x] [inspect] The user approved 07's row plan before the merge
- [x] [inspect] The stage passes review, root `bun run test`, `TZ=UTC bun run test`, `bun lint`, `bun run build`, and the API typecheck, tests and `openapi:check`
- [x] [inspect] Live: `/v1/sitemap` returns 200, both CDO city requests return identical sets, and anonymous cafe list carries the public cache header
- [ ] [inspect] After the migrate job: the survivor shows the corrected details and the old URL redirects
  - Verified live: `/cafes/mimoosa-cat-cafe-surigao-city-surigao-del-norte` (and `/menu`) 301 to the survivor. The corrected survivor details are pending the `drizzle-migrations` job (03:00 UTC 2026-01-01) or a manual `bun run --cwd api migrate`; the migration itself was verified on a scratch database and the row plan was approved. Closing ticket: 15 (final live checks).
- [x] [inspect] The user confirms stage 2 may start

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
