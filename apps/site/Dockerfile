# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps
WORKDIR /repo/apps/site
COPY packages/pxl-ui/package.json /repo/packages/pxl-ui/package.json
COPY packages/pxl-auth/package.json /repo/packages/pxl-auth/package.json
COPY packages/pxl-analytics/package.json /repo/packages/pxl-analytics/package.json
COPY apps/site/package.json apps/site/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM node:24-bookworm-slim AS builder
WORKDIR /repo/apps/site
COPY --from=deps /repo/apps/site/node_modules ./node_modules
COPY packages/pxl-ui /repo/packages/pxl-ui
COPY packages/pxl-auth /repo/packages/pxl-auth
COPY packages/pxl-analytics /repo/packages/pxl-analytics
COPY apps/site ./
ARG NEXT_PUBLIC_CF_BEACON_TOKEN=
ARG NEXT_PUBLIC_POSTHOG_KEY=
ARG NEXT_PUBLIC_POSTHOG_HOST=
ENV NEXT_PUBLIC_CF_BEACON_TOKEN=$NEXT_PUBLIC_CF_BEACON_TOKEN
ENV NEXT_PUBLIC_POSTHOG_KEY=$NEXT_PUBLIC_POSTHOG_KEY
ENV NEXT_PUBLIC_POSTHOG_HOST=$NEXT_PUBLIC_POSTHOG_HOST
ENV NEXT_TELEMETRY_DISABLED=1
ARG SKIP_TYPECHECK=0
ENV SKIP_TYPECHECK=$SKIP_TYPECHECK
RUN --mount=type=cache,target=/repo/apps/site/.next/cache npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /repo/apps/site/public ./public
COPY --from=builder --chown=nextjs:nodejs /repo/apps/site/.next/standalone/apps/site ./
COPY --from=builder --chown=nextjs:nodejs /repo/apps/site/.next/static ./.next/static

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
