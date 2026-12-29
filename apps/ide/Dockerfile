# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps
WORKDIR /repo/apps/ide
COPY packages/pxl-ui/package.json /repo/packages/pxl-ui/package.json
COPY packages/pxl-auth/package.json /repo/packages/pxl-auth/package.json
COPY packages/pxl-policy/package.json /repo/packages/pxl-policy/package.json
COPY packages/pxl-ide-protocol/package.json /repo/packages/pxl-ide-protocol/package.json
COPY packages/pxl-analytics/package.json /repo/packages/pxl-analytics/package.json
COPY packages/pxl-server/package.json /repo/packages/pxl-server/package.json
COPY apps/ide/package.json apps/ide/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM node:24-bookworm-slim AS builder
WORKDIR /repo/apps/ide
COPY --from=deps /repo/apps/ide/node_modules ./node_modules
COPY packages/pxl-ui /repo/packages/pxl-ui
COPY packages/pxl-auth /repo/packages/pxl-auth
COPY packages/pxl-policy /repo/packages/pxl-policy
COPY packages/pxl-ide-protocol /repo/packages/pxl-ide-protocol
COPY packages/pxl-analytics /repo/packages/pxl-analytics
COPY packages/pxl-server /repo/packages/pxl-server
COPY apps/ide ./
ARG NEXT_PUBLIC_RUN_URL=https://arena.psutacm.com/api/ide/public-run
ARG NEXT_PUBLIC_FALLBACK_RUN_URL=
ARG NEXT_PUBLIC_FALLBACK_RUN_URLS=
ARG NEXT_PUBLIC_CF_BEACON_TOKEN=
ENV NEXT_PUBLIC_RUN_URL=$NEXT_PUBLIC_RUN_URL
ENV NEXT_PUBLIC_FALLBACK_RUN_URL=$NEXT_PUBLIC_FALLBACK_RUN_URL
ENV NEXT_PUBLIC_FALLBACK_RUN_URLS=$NEXT_PUBLIC_FALLBACK_RUN_URLS
ENV NEXT_PUBLIC_CF_BEACON_TOKEN=$NEXT_PUBLIC_CF_BEACON_TOKEN
ENV NEXT_TELEMETRY_DISABLED=1
ARG SKIP_TYPECHECK=0
ENV SKIP_TYPECHECK=$SKIP_TYPECHECK
RUN --mount=type=cache,target=/repo/apps/ide/.next/cache npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /repo/apps/ide/public ./public
COPY --from=builder --chown=nextjs:nodejs /repo/apps/ide/.next/standalone/apps/ide ./
COPY --from=builder --chown=nextjs:nodejs /repo/apps/ide/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /repo/apps/ide/server.mjs ./server.mjs
COPY --from=builder --chown=nextjs:nodejs /repo/apps/ide/server ./server
# Runtime modules used by the custom WebSocket + Postgres room server.
COPY --from=deps --chown=nextjs:nodejs /repo/apps/ide/node_modules/ws ./node_modules/ws
COPY --from=deps --chown=nextjs:nodejs /repo/apps/ide/node_modules/yjs ./node_modules/yjs
COPY --from=deps --chown=nextjs:nodejs /repo/apps/ide/node_modules/y-protocols ./node_modules/y-protocols
COPY --from=deps --chown=nextjs:nodejs /repo/apps/ide/node_modules/lib0 ./node_modules/lib0
COPY --from=deps --chown=nextjs:nodejs /repo/apps/ide/node_modules/postgres ./node_modules/postgres
COPY --from=builder --chown=nextjs:nodejs /repo/packages/pxl-server ./node_modules/@pxl/server

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
