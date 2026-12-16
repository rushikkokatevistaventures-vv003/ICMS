# ICMS Cloud Deployment Guide (Render + Netlify)

## 1. Deployment Architecture

ICMS is prepared for deployment on **Render** (Backend API), **Prisma Postgres** (Managed PostgreSQL), and **Netlify** (Frontend SPA):

1. **Frontend — Netlify Static Site ([netlify.toml](../netlify.toml)):**
   - Hosts the React + Vite SPA (`apps/web/dist`) on Netlify CDN over HTTPS.
   - Routes `/api/*` through Netlify's reverse proxy (`status = 200`, `force = true`) to `https://icms-api.onrender.com/api/:splat` before the SPA fallback, so the browser sends all `/api/v1/...` requests same-origin with `credentials: 'include'`.
   - Enforces client-side SPA routing fallback (`/* -> /index.html`, HTTP `200`).
2. **Backend — Render Web Service ([render.yaml](../render.yaml)):**
   - Runs the NestJS modular monolith (`apps/api/dist/main.js`) bound to `0.0.0.0` using Render's injected `process.env.PORT`.
   - Exposes `GET /api/v1/health` (PostgreSQL-backed readiness check returning `200` or `503`) for Render health checks and `GET /api/v1/health/live` (`200`) for liveness checks.
   - Configured with `TRUST_PROXY=true`, `enableShutdownHooks()` for zero-downtime `SIGTERM` database disconnection, Helmet headers, Swagger disabled in `NODE_ENV=production`, and `ThrottlerGuard` rate limiting.
3. **Database — Prisma Postgres ([render.yaml](../render.yaml)):**
   - Pooled runtime connection injected via `DATABASE_URL` (`pooled.db.prisma.io`) and direct migration/admin connection injected via `DIRECT_URL` (`db.prisma.io`) — no Render PostgreSQL database is provisioned by `render.yaml`.
   - Separate from local Docker Compose PostgreSQL (`LOCAL_DATABASE_URL` in `docker-compose.yml`).

> [!IMPORTANT]
> **Production Object Storage (Backblaze B2):** In `NODE_ENV=production` (`APP_ENV !== staging`), [env.schema.ts](../apps/api/src/config/env.schema.ts) **requires** `STORAGE_DRIVER=s3` and all Backblaze B2 `S3_*` variables (`HTTPS` endpoint enforced), preventing silent fallback to ephemeral Render disk storage. Local disk storage (`STORAGE_DRIVER=local`) remains active for development and temporary staging tests.

---

## 2. Backend Setup (Render Web Service + PostgreSQL)

### 2.1 Verified Build & Start Commands

From repository root ([render.yaml](../render.yaml)):

- **Build Command:**
  ```sh
  pnpm install --frozen-lockfile && pnpm --filter @icms/shared build && pnpm --filter @icms/api db:generate && pnpm --filter @icms/api build
  ```
- **Start Command:**
  ```sh
  pnpm --filter @icms/api db:migrate:deploy && pnpm --filter @icms/api start
  ```
- **Health Check Path:** `/api/v1/health`

### 2.2 Initial Database Metadata & First Super Admin

1. Ensure migrations succeed on boot (`prisma migrate deploy` applies `20261214075443_init`, including PostgreSQL constraints `uq_one_running_timer_per_emp` and `chk_approval_no_self_assign`).
2. Seed production system metadata **once** via Render Shell (this skips all `DEV-EMP-*` demo accounts because `NODE_ENV=production`):
   ```sh
   NODE_ENV=production SEED_DEV_DATA=false pnpm --filter @icms/api db:seed
   ```
   This initializes RBAC roles, permissions, leave categories, `timezone = Asia/Kolkata`, and `security.mfa_policy = ROLE_BASED` (requiring MFA for `SUPER_ADMIN` and `HR_ADMIN`).
3. **First Super Admin Account (One-Time Production Bootstrap):** Public registration is disabled by design (`POST /api/v1/admin/users` requires authentication). After seeding system metadata, provision the single initial `SUPER_ADMIN` user once via Render Shell (secrets passed by environment variable, never CLI args):
   ```sh
   BOOTSTRAP_ADMIN_EMAIL=admin@yourcompany.com BOOTSTRAP_ADMIN_PASSWORD='<strong-12+-char-passphrase>' pnpm --filter @icms/api db:bootstrap-admin
   ```
   The CLI refuses duplicate runs once any `SUPER_ADMIN` exists, hashes the password with Argon2id, and records `SUPER_ADMIN_BOOTSTRAPPED` in `audit_logs`. Complete mandatory TOTP MFA enrollment on first sign-in.

---

## 3. Frontend Setup (Netlify)

### 3.1 Verified Build & Redirect Settings

Configured in [netlify.toml](../netlify.toml):

- **Base directory:** Repository root (so pnpm workspace resolves `@icms/shared`)
- **Build command:**
  ```sh
  pnpm --filter @icms/shared build && pnpm --filter @icms/web build
  ```
- **Publish directory:** `apps/web/dist`
- **API proxy rewrite (must precede `/*` SPA fallback):** `/api/* -> https://icms-api.onrender.com/api/:splat` (`status = 200`, `force = true`)
- **SPA fallback:** `/* -> /index.html` (HTTP `200`)
- **Node version:** `22`

### 3.2 Environment Variable

Configured in `[build.environment]` inside [netlify.toml](../netlify.toml) (and must match or be unset in Netlify Site Configuration -> Environment variables):

- `VITE_API_URL=/api/v1`

Do **not** set `VITE_API_URL` to the direct `*.onrender.com` URL in the Netlify dashboard (dashboard environment variables override `netlify.toml`), and do **not** place database URLs, session secrets, MFA keys, or SMTP credentials in Netlify environment variables.

---

## 4. Same-Origin Proxy Cookies, CORS & MFA Security Checklist

1. Set Render `CORS_ORIGIN` to the exact Netlify HTTPS origin (e.g., `https://vistaventures-icms.netlify.app`).
2. Set `FRONTEND_URL` to the primary frontend URL (`https://vistaventures-icms.netlify.app`) so password reset emails generate valid links even if `CORS_ORIGIN` lists multiple origins.
3. Because Netlify proxies `/api/*` to Render on the same frontend origin, configure Render with `SESSION_COOKIE_SAME_SITE=lax` (with `Secure=true` and `HttpOnly=true` in production). Render must **not** set a `Domain=` attribute on `Set-Cookie`, allowing the browser to store a host-only first-party cookie on `vistaventures-icms.netlify.app` and forward `Cookie` headers on subsequent `/api/v1/*` requests through Netlify.
   - **Proxy assumptions & timeout note:** Netlify's proxy forwards response `Set-Cookie` and request `Cookie` headers transparently, and respects `TRUST_PROXY=true` on Render. However, Netlify synchronous proxy rewrites enforce a ~26–30s upstream timeout: if Render is on the `free` plan and asleep after 15 minutes of inactivity, the first request after idle may time out (`502`/`504`) while Render wakes up.
4. Confirm host NTP time is accurate (standard on Render) for 6-digit SHA-1 TOTP verification (`TOTP_WINDOW=2`).

---

## 5. Legacy Container Templates (`docker/`)

The `docker/` directory ([api.Dockerfile](../docker/api.Dockerfile), [web.Dockerfile](../docker/web.Dockerfile), and [nginx.conf](../docker/nginx.conf)) holds the original Phase 1 container templates referenced in [ARCHITECTURE.md](./ARCHITECTURE.md) (`web.Dockerfile` copies `docker/nginx.conf`). It is preserved intact for reference, but is **not referenced** by [docker-compose.yml](../docker-compose.yml), [docker-compose.prod.yml](../docker-compose.prod.yml) (which uses [apps/api/Dockerfile](../apps/api/Dockerfile), [apps/web/Dockerfile](../apps/web/Dockerfile), and `infra/nginx/`), or the Render/Netlify blueprints ([render.yaml](../render.yaml), [render.staging.yaml](../render.staging.yaml), [netlify.toml](../netlify.toml)).
