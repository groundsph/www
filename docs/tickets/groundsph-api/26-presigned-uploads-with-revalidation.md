# 26: Uploads: presigned direct-to-R2 with server re-validation

**What to build:** A phone can upload a photo without the request passing through the API, so a slow
connection does not hit the proxy's write timeout, and the server re-checks the object before it is
published so the presigned address is never a trust boundary.

**Type:** feature

**Blocked by:** 01, 19

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Storage),
`docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Constraints), `GLOSSARY.md`.

**Seams:** the upload completion trust boundary. Catches trusting the client's declared type or size.
Misses storage-provider failures.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/69
**Tracker state:** in_progress
**Status:** done

- [x] [test] An upload request returns a short-lived presigned address and an upload identifier, and the
  bytes never pass through the API
- [x] [test] A completion call re-reads the stored object and rejects a size, content type or magic byte
  that does not match what was declared
- [x] [test] An object whose bytes do not match its extension is rejected
- [x] [test] The completion call accepts a HEIC/HEIF original from an iOS photo picker, and the
  declared accepted-type list is enforced as stated
- [x] [test] A caller cannot complete an upload that belongs to someone else
- [x] [test] Deleting an upload resolves its key from the row, never from a caller-supplied string
- [x] [inspect] The direct multipart path remains for small files only; the report names its size ceiling
