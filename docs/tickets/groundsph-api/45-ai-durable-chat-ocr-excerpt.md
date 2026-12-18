# 45: AI: the durable chat log, OCR jobs, excerpt, models, usage

**What to build:** A question is answered by a stream that survives the app being backgrounded, because
the answer is written to a durable log and the stream is a view over it. Menu scanning becomes an upload
followed by a job rather than a request that carries the image.

**Type:** feature

**Blocked by:** 20, 26

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`ai`),
`docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (On-device grounding, Chat quota),
`GLOSSARY.md`.

**Seams:** the HTTP surface, the stream endpoint and the auth guard boundary. Catches an answer lost when
the connection drops and usage metered inside a request that never completed. Misses the model's quality.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/89
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Generation continues and the answer is retrievable after the client disconnects mid-stream
- [ ] [test] A reconnect with a last-event identifier replays from the log rather than restarting
- [ ] [test] Usage is metered by the detached task, so a dropped connection does not leave usage
  unrecorded or a conversation half-written
- [ ] [test] The stream sends a keep-alive comment often enough that an idle connection is not closed
- [ ] [test] An OCR job starts from an uploaded object rather than an image in the request body
- [ ] [test] A stream response is not buffered or compressed by an intermediary
- [ ] [test] Excerpt generation requires a session
- [ ] [inspect] The report names the response headers that prevent buffering
