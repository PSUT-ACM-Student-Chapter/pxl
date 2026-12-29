# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps
WORKDIR /repo/apps/analytics
COPY packages/pxl-ui/package.json /repo/packages/pxl-ui/package.json
COPY packages/pxl-auth/package.json /repo/packages/pxl-auth/package.json
COPY packages/pxl-policy/package.json /repo/packages/pxl-policy/package.json
COPY packages/pxl-analytics/package.json /repo/packages/pxl-analytics/package.json
COPY packages/pxl-experiments/package.json /repo/packages/pxl-experiments/package.json
COPY packages/pxl-server/package.json /repo/packages/pxl-server/package.json
COPY apps/analytics/package.json apps/analytics/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM node:24-bookworm-slim AS builder
WORKDIR /repo/apps/analytics
COPY --from=deps /repo/apps/analytics/node_modules ./node_modules
COPY packages/pxl-ui /repo/packages/pxl-ui
COPY packages/pxl-auth /repo/packages/pxl-auth
COPY packages/pxl-policy /repo/packages/pxl-policy
COPY packages/pxl-analytics /repo/packages/pxl-analytics
COPY packages/pxl-experiments /repo/packages/pxl-experiments
COPY packages/pxl-server /repo/packages/pxl-server
COPY apps/analytics ./
ARG NEXT_PUBLIC_APP_URL=https://analytics.psutacm.com
ARG NEXT_PUBLIC_ARENA_URL=https://arena.psutacm.com
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_ARENA_URL=$NEXT_PUBLIC_ARENA_URL
ENV NEXT_TELEMETRY_DISABLED=1
ARG SKIP_TYPECHECK=0
ENV SKIP_TYPECHECK=$SKIP_TYPECHECK
RUN --mount=type=cache,target=/repo/apps/analytics/.next/cache npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /repo/apps/analytics/.next/standalone/apps/analytics ./
COPY --from=builder --chown=nextjs:nodejs /repo/apps/analytics/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /repo/apps/analytics/drizzle/*.sql ./drizzle/
COPY --from=builder --chown=nextjs:nodejs /repo/apps/analytics/drizzle/meta/_journal.json ./drizzle/meta/_journal.json
COPY --from=builder --chown=nextjs:nodejs /repo/apps/analytics/scripts/migrate.mjs ./scripts/migrate.mjs
# Ensure drizzle-orm/postgres-js/migrator and postgres are always available for startup migrations.
COPY --from=deps --chown=nextjs:nodejs /repo/apps/analytics/node_modules/drizzle-orm ./node_modules/drizzle-orm
COPY --from=deps --chown=nextjs:nodejs /repo/apps/analytics/node_modules/postgres ./node_modules/postgres

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["sh", "-c", "node scripts/migrate.mjs && exec node server.js"]
