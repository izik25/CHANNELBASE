# Deployment notes

This repository is a pnpm/Turborepo monorepo with three deployable processes plus infrastructure.

## Production: Hostinger VPS

Production runs on the Hostinger VPS (`191.215.38.220`) at https://channelbase.online
(`www.` redirects to it; both are A records in Hostinger hPanel), as a Docker Compose stack defined in
[`deploy/`](../deploy). To ship the current working tree (committed or not), from Git Bash:

```bash
bash deploy/deploy.sh
```

This uploads the source to `/opt/channelbase/src`, prepares the server, rebuilds the images
on the VPS, applies pending Prisma migrations and restarts the stack.

| What | Where |
|---|---|
| Secrets and config | `/opt/channelbase/.env.production` on the server; generated on first deploy from `deploy/.env.production.example`, never overwritten |
| Database | `channelbase-prod_postgres_data` volume |
| Generated assets | `channelbase-prod_storage_data` volume, shared by `api` and `worker` |
| Backups | Daily DB dump to `/opt/backups/channelbase`, kept 14 days |

Logs and status, on the server:

```bash
cd /opt/channelbase/src/deploy
C="docker compose --env-file /opt/channelbase/.env.production"
$C ps
$C logs -f --tail=100 api worker
```

**The VPS is shared with IZIK OS**, which owns port 80 (project `docker`, `/opt/izik-group-os`).
This stack must stay isolated from it: it publishes only port 443, and Caddy issues certificates
over TLS-ALPN-01 because the HTTP-01 challenge would need port 80. The one exception, temporary until
CHANNELBASE gets its own server: plain `http://channelbase.online` arrives at IZIK OS's nginx, so its
`docker/nginx.conf` (IZIK OS project, and on the server) has a server block that only 301s this domain
to HTTPS. Remove it after the move. Caddy also sends HSTS so browsers stop trying HTTP.

Caddy routes `/api/*` to the API with the prefix stripped, so `API_URL`, `NEXT_PUBLIC_API_URL` and
every external redirect URI or webhook end in `/api` (for example
`https://<domain>/api/billing/webhook`), while the routes in `apps/api` have no prefix.

**After editing `.env.production`:** run `bash deploy/deploy.sh`. A changed `DOMAIN` must go through
a rebuild because it is inlined into the web bundle.

**Schema changes:** generate a migration with `pnpm db:migrate` and commit it; deploys apply it with
`prisma migrate deploy`. A local database created with `db:push` needs one baseline first:
`pnpm --filter @channelbase/database exec dotenv -e ../../.env -- prisma migrate resolve --applied 00000000000000_init`.

The rest of this document describes the pieces in general terms.

## Processes to deploy

| Process | Command | Notes |
|---|---|---|
| `apps/web` | `pnpm --filter @channelbase/web build && pnpm --filter @channelbase/web start` | Standard Next.js deploy (Vercel, or any Node host) |
| `apps/api` | `pnpm --filter @channelbase/api build && pnpm --filter @channelbase/api start` | Needs `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `ENCRYPTION_KEY` |
| `apps/worker` | `pnpm --filter @channelbase/worker build && pnpm --filter @channelbase/worker start` | Same env as the API; scale horizontally by running multiple instances (BullMQ handles concurrency safely) |

## Infrastructure

- **PostgreSQL** — run `pnpm --filter @channelbase/database db:deploy` (applies committed
  migrations; use `prisma migrate dev` locally to generate them first — this repo ships with
  `db:push` for rapid local iteration, but production should use real migrations).
- **Redis** — used for both BullMQ (job queue) and pub/sub (SSE progress streaming). A single
  Redis instance can serve both roles.
- **Object storage** — set `STORAGE_DRIVER=s3` with `S3_BUCKET`/`S3_ACCESS_KEY`/`S3_SECRET_KEY`
  (works against AWS S3 or any S3-compatible provider). The `local` driver writes to disk on
  whichever machine the API process runs on, which doesn't work across multiple hosts or ephemeral
  containers; the single-host VPS stack uses it with a volume shared by `api` and `worker`.
- **ffmpeg** — install the `ffmpeg` binary on any host running `apps/worker` if you want real
  video composition (`packages/production`) and real mock-video test clips
  (`packages/providers/src/video/mock.ts`) instead of the JSON-manifest fallback.

## Secrets

Never commit `.env`. At minimum, rotate `JWT_SECRET` and `ENCRYPTION_KEY` away from the `.env.example`
placeholders before any non-local deployment — `ENCRYPTION_KEY` in particular is what protects
`PlatformAccount` OAuth tokens at rest (AES-256-GCM, see `apps/api/src/lib/encryption.ts`).

## Feature flags

`FEATURE_YOUTUBE_PUBLISHING`, `FEATURE_REAL_VIDEO_GENERATION`, `FEATURE_REAL_IMAGE_GENERATION`
gate functionality that's architecturally complete but should stay off until you've configured the
corresponding real credentials.

`AUTOPILOT_PAUSED=true` is the emergency stop for autopilot (see docs/PRODUCTION_PIPELINE.md):
the worker's scheduler keeps running but starts, retries and publishes nothing. Channels keep their
mode, so setting it back to `false` (and recreating the worker) resumes everything.

## Billing webhooks

If you configure `BILLING_PROVIDER=stripe`, point a Stripe webhook at
`POST /billing/webhook` on the API's public URL and set `STRIPE_WEBHOOK_SECRET`.
