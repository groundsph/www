# Deferred backlog

Items the specs defer, tracked as Gitea issues. Each names what it is, why it is deferred, and the
condition that resolves it. None blocks the ticket graph.

| Issue | Item | Resolve when |
|---|---|---|
| [#114](https://git.ranio.xyz/groundsph/www/issues/114) | Repair the Drizzle migration journal | The identity migration's contract step has landed |
| [#115](https://git.ranio.xyz/groundsph/www/issues/115) | Migrate the API to Elysia 2.0 | 2.0 is stable and plugin peer ranges accept it |
| [#116](https://git.ranio.xyz/groundsph/www/issues/116) | Replace the full catalogue snapshot with delta synchronisation | The catalogue is large enough that a snapshot is no longer trivial |
| [#117](https://git.ranio.xyz/groundsph/www/issues/117) | `profiles.passport` is a second source of truth alongside `cafe_visits` | After the identity migration's contract step |
| [#118](https://git.ranio.xyz/groundsph/www/issues/118) | The `extensions` schema and its unused extensions | After the contract step, under a human-approved plan |
| [#119](https://git.ranio.xyz/groundsph/www/issues/119) | The System's daily cron endpoint has no lock | The API takes over the cron at System retirement |
| [#120](https://git.ranio.xyz/groundsph/www/issues/120) | TOTP confirmation is dead code | The step-up layer is built, or the method is removed |
| [#121](https://git.ranio.xyz/groundsph/www/issues/121) | Turn on App Attest enforcement for presence submissions | The iOS app ships |
| [#122](https://git.ranio.xyz/groundsph/www/issues/122) | Build the offline basemap pipeline | With the iOS app |
| [#123](https://git.ranio.xyz/groundsph/www/issues/123) | `totalContribution` has no writer anywhere | Before the collapse lands, or the ordering is removed |
| [#124](https://git.ranio.xyz/groundsph/www/issues/124) | Production may carry foreign keys to `profiles` the schema does not declare | On the rehearsal copy, before the repoint |
| [#125](https://git.ranio.xyz/groundsph/www/issues/125) | No surface exists to review a menu-scan batch | Before the API is used by a client |
| [#126](https://git.ranio.xyz/groundsph/www/issues/126) | Decide whether audit-log access is admin-only or admin-or-moderator | Before the API is used by a client |
| [#127](https://git.ranio.xyz/groundsph/www/issues/127) | Decide whether a notification service extension is built | With the iOS app |
| [#128](https://git.ranio.xyz/groundsph/www/issues/128) | Decide whether to use widget push | With the iOS app, if the reload budget proves insufficient |
| [#129](https://git.ranio.xyz/groundsph/www/issues/129) | Decide how supporter status appears inside the app on non-US storefronts | Before submission |
