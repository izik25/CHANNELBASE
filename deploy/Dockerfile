# Build context is the repo root. Targets:
#   server — apps/api, apps/worker and the Prisma migrate job. These run from TypeScript
#            source via tsx because every workspace package exports ./src/index.ts.
#   web    — apps/web. NEXT_PUBLIC_API_URL is inlined at build time.
FROM node:22-bookworm-slim AS base
ENV CI=true
RUN npm install -g pnpm@9.15.0
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl ffmpeg fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

# pnpm fetch only needs the lockfile, so the download layer survives source changes.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile
RUN pnpm db:generate

FROM deps AS server
ENV NODE_ENV=production
RUN mkdir -p /data/storage && chown node:node /data/storage
USER node

FROM deps AS web
ARG NEXT_PUBLIC_API_URL
ENV NODE_OPTIONS=--max-old-space-size=1536
RUN pnpm --filter @channelbase/web build
RUN chown -R node:node /repo/apps/web/.next
ENV NODE_ENV=production
ENV NODE_OPTIONS=
USER node
WORKDIR /repo/apps/web
CMD ["./node_modules/.bin/next", "start", "-p", "3000"]
