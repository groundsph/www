# syntax=docker/dockerfile:1
# Built with the repository root as the Docker context so the API can read the
# shared root database schema, Drizzle config, migration history and Better Auth
# configuration without installing the website's dependency tree.
FROM oven/bun:1.4.5-alpine AS deps
WORKDIR /app
COPY api/package.json api/bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.4.5-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001

COPY --from=deps /app/node_modules ./node_modules
COPY api/package.json api/bun.lock api/tsconfig.json api/bunfig.toml ./api/
COPY api/src ./api/src

COPY db/index.ts ./db/index.ts
COPY db/schema ./db/schema
COPY lib/auth-config.ts ./lib/auth-config.ts
COPY drizzle/migrations ./drizzle/migrations
COPY drizzle.config.ts ./drizzle.config.ts

RUN chmod -R a+rX /app/api /app/db /app/lib /app/drizzle /app/drizzle.config.ts
USER bun
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:' + (process.env.PORT ?? 3001) + '/healthz'); process.exit(r.ok ? 0 : 1)"]
CMD ["bun", "api/src/index.ts"]
