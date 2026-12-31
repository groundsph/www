# syntax=docker/dockerfile:1
# Built with the repository root as the Docker context so the API can read the
# shared root database schema, Drizzle config and migration history without
# installing the website's dependency tree.
FROM oven/bun:1.4.5-alpine AS deps
WORKDIR /app/api
COPY api/package.json api/bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.4.5-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001

COPY --from=deps /app/api/node_modules ./api/node_modules
# Root files (db, lib, utils) resolve the API's own dependencies only.
RUN ln -s /app/api/node_modules /app/node_modules
COPY api/package.json api/bun.lock api/tsconfig.json api/bunfig.toml ./api/
COPY api/src ./api/src
COPY tsconfig.json ./tsconfig.json

COPY db/index.ts ./db/index.ts
COPY db/schema ./db/schema
COPY lib/auth-config.ts ./lib/auth-config.ts
COPY utils/allergens.ts ./utils/allergens.ts
COPY utils/ai/tool-definitions.ts ./utils/ai/tool-definitions.ts
COPY utils/auth/profile-provisioning.ts ./utils/auth/profile-provisioning.ts
COPY utils/auth/visitor-address.ts ./utils/auth/visitor-address.ts
COPY utils/owner/owner-editable-fields.ts ./utils/owner/owner-editable-fields.ts
COPY utils/payment-methods.ts ./utils/payment-methods.ts
COPY utils/password-reset.ts ./utils/password-reset.ts
COPY utils/types/blog-blocks.ts ./utils/types/blog-blocks.ts
COPY utils/storage/types.ts ./utils/storage/types.ts
COPY utils/storage/helpers.ts ./utils/storage/helpers.ts
COPY utils/storage/factory.ts ./utils/storage/factory.ts
COPY utils/storage/providers/cloudflare-r2.ts ./utils/storage/providers/cloudflare-r2.ts
COPY utils/email.ts ./utils/email.ts
COPY emails ./emails
COPY utils/leaderboard.ts ./utils/leaderboard.ts
COPY utils/profile ./utils/profile
COPY utils/filters.ts ./utils/filters.ts
COPY utils/canonical-city.ts ./utils/canonical-city.ts
COPY utils/ph-regions.ts ./utils/ph-regions.ts
COPY utils/date/leaderboard-months.ts ./utils/date/leaderboard-months.ts
COPY drizzle/migrations ./drizzle/migrations
COPY drizzle.config.ts ./drizzle.config.ts

RUN chmod -R a+rX /app/api /app/db /app/drizzle /app/drizzle.config.ts /app/emails /app/lib /app/utils
USER bun
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:' + (process.env.PORT ?? 3001) + '/healthz'); process.exit(r.ok ? 0 : 1)"]
CMD ["bun", "api/src/index.ts"]
