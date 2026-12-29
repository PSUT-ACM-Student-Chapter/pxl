# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps
WORKDIR /repo/apps/arena
COPY packages/pxl-ui/package.json /repo/packages/pxl-ui/package.json
COPY packages/pxl-auth/package.json /repo/packages/pxl-auth/package.json
COPY packages/pxl-policy/package.json /repo/packages/pxl-policy/package.json
COPY packages/pxl-ide-protocol/package.json /repo/packages/pxl-ide-protocol/package.json
COPY packages/pxl-rating/package.json /repo/packages/pxl-rating/package.json
COPY packages/pxl-experiments/package.json /repo/packages/pxl-experiments/package.json
COPY packages/pxl-analytics/package.json /repo/packages/pxl-analytics/package.json
COPY packages/pxl-server/package.json /repo/packages/pxl-server/package.json
COPY apps/arena/package.json apps/arena/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM node:24-bookworm-slim AS builder
WORKDIR /repo/apps/arena
COPY --from=deps /repo/apps/arena/node_modules ./node_modules
COPY packages/pxl-ui /repo/packages/pxl-ui
COPY packages/pxl-auth /repo/packages/pxl-auth
COPY packages/pxl-policy /repo/packages/pxl-policy
COPY packages/pxl-ide-protocol /repo/packages/pxl-ide-protocol
COPY packages/pxl-rating /repo/packages/pxl-rating
COPY packages/pxl-experiments /repo/packages/pxl-experiments
COPY packages/pxl-analytics /repo/packages/pxl-analytics
COPY packages/pxl-server /repo/packages/pxl-server
COPY apps/arena ./
ARG NEXT_PUBLIC_APP_URL=https://arena.psutacm.com
ARG NEXT_PUBLIC_REVIEWS_URL=https://reviews.psutacm.com
ARG NEXT_PUBLIC_CF_BEACON_TOKEN=
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_REVIEWS_URL=$NEXT_PUBLIC_REVIEWS_URL
ENV NEXT_PUBLIC_CF_BEACON_TOKEN=$NEXT_PUBLIC_CF_BEACON_TOKEN
ENV NEXT_TELEMETRY_DISABLED=1
ARG SKIP_TYPECHECK=0
ENV SKIP_TYPECHECK=$SKIP_TYPECHECK
RUN --mount=type=cache,target=/repo/apps/arena/.next/cache npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /repo/apps/arena/public ./public
COPY --from=builder --chown=nextjs:nodejs /repo/apps/arena/.next/standalone/apps/arena ./
COPY --from=builder --chown=nextjs:nodejs /repo/apps/arena/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /repo/apps/arena/drizzle/*.sql ./drizzle/
COPY --from=builder --chown=nextjs:nodejs /repo/apps/arena/drizzle/meta/_journal.json ./drizzle/meta/_journal.json
COPY --from=builder --chown=nextjs:nodejs /repo/apps/arena/scripts/migrate.mjs ./scripts/migrate.mjs
# Ensure drizzle-orm/postgres-js/migrator and postgres are always available for startup migrations.
COPY --from=deps --chown=nextjs:nodejs /repo/apps/arena/node_modules/drizzle-orm ./node_modules/drizzle-orm
COPY --from=deps --chown=nextjs:nodejs /repo/apps/arena/node_modules/postgres ./node_modules/postgres

# GitHub Actions injects SOURCE_COMMIT at build time; store in APP_COMMIT so Coolify's runtime
# SOURCE_COMMIT=HEAD (on Docker Image apps) cannot overwrite it. Placing ARG after COPY keeps caching intact.
ARG SOURCE_COMMIT=
ENV APP_COMMIT=$SOURCE_COMMIT

# Pre-create writable default ICPC storage directory (/app/.icpc-data) owned by nextjs.
RUN mkdir -p /app/.icpc-data /app/data/icpc-problems && chown -R nextjs:nodejs /app/.icpc-data /app/data

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["sh", "-c", "node scripts/migrate.mjs && exec node server.js"]
