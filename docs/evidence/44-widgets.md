# Ticket 44: Widget data — sized image evidence

- Date: 2026-12-29 (UTC).
- Verification: fetched real widget image URLs derived by `sizedImageUrl` against `cdn.grounds.ph`
  using `curl`, recording HTTP status and `Content-Type` for each address. Cloudflare Image
  Resizing is enabled on the zone: all three sized requests returned 200 with image content types
  and smaller payloads than their originals.
- Widths verified from `WIDGET_IMAGE_WIDTHS`: thumbnail and cover at 640, avatar at 128.

| Kind | Source URL | Sized URL | Status | Content-Type | Bytes |
|---|---|---|---|---|---:|
| Cafe thumbnail | `https://cdn.grounds.ph/cafes/7cdbd0f5-3a43-44ca-b374-072c48ad83ae/1767364363182-05bnnk.webp` | `https://cdn.grounds.ph/cdn-cgi/image/width=640,format=auto/cafes/7cdbd0f5-3a43-44ca-b374-072c48ad83ae/1767364363182-05bnnk.webp` | 200 | `image/jpeg` | 60147 |
| Avatar | `https://cdn.grounds.ph/avatars/7cdbd0f5-3a43-44ca-b374-072c48ad83ae/1771145468332.jpg` | `https://cdn.grounds.ph/cdn-cgi/image/width=128,format=auto/avatars/7cdbd0f5-3a43-44ca-b374-072c48ad83ae/1771145468332.jpg` | 200 | `image/jpeg` | 8713 |
| Blog cover | `https://cdn.grounds.ph/blogs/5f60e99f-7e4b-445a-9850-69458e505e0d/1786460542876-yidvsd.jpg` | `https://cdn.grounds.ph/cdn-cgi/image/width=640,format=auto/blogs/5f60e99f-7e4b-445a-9850-69458e505e0d/1786460542876-yidvsd.jpg` | 200 | `image/jpeg` | 85131 |

Original responses for comparison: cafe thumbnail 200 `image/webp` 158754 bytes, avatar 200
`image/jpeg` 57752 bytes, blog cover 200 `image/jpeg` 204446 bytes.

Non-CDN avatars and blog covers are now returned as `null` by `sizedAvatarUrl` / `sizedCoverUrl`
instead of passing through unresized, so widgets fall back to initials/placeholders. Covered by
`api/src/widgets/__tests__/widget-images.test.ts`.
