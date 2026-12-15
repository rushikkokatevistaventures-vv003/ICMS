# ICMS Cloud Deployment Guide (Render + Netlify)

## 1. Deployment Architecture

ICMS is prepared for deployment strictly on **Render** (Backend API + Managed PostgreSQL) and **Netlify** (Frontend SPA):

1. **Frontend — Netlify Static Site ([netlify.toml](../netlify.toml)):**
   - Hosts the React + Vite SPA (`apps/web/dist`) on Netlify CDN over HTTPS.
   - Calls the Render backend API via `VITE_API_URL` (`https://<render-api>.onrender.com/api/v1`) with `credentials: 'include'`.
   - Enforces client-side SPA routing fallback (`/* -> /index.html`, HTTP `200`).
2. **Backend — Render Web Service ([render.yaml](../render.yaml)):**
   - Runs the NestJS modular monolith (`apps/api/dist/main.js`) bound to `0.0.0.0` using Render's injected `process.env.PORT`.
   - Exposes `GET /api/v1/health` (PostgreSQL-backed readiness check returning `200` or `503`) for Render health checks and `GET /api/v1/health/live` (`200`) for liveness checks.
   - Configured with `TRUST_PROXY=true`, `enableShutdownHooks()` for zero-downtime `SIGTERM` database disconnection, Helmet headers, Swagger disabled in `NODE_ENV=production`, and `ThrottlerGuard` rate limiting.
3. **Database — Render Managed PostgreSQL ([render.yaml](../render.yaml)):**
   - Private internal PostgreSQL connection injected via `DATABASE_URL`.
   - Separate from local Docker Compose PostgreSQL (`docker-compose.yml`).

> [!IMPORTANT]
> **File Uploads / Object Storage Caveat:** [StorageService](../apps/api/src/modules/storage/storage.service.ts) currently uses local disk (`STORAGE_DRIVER=local`). Render Web Service filesystems are **ephemeral** across deploys and restarts. Before accepting production employee documents, project documents, task attachments, or expense receipts, integrate a private S3-compatible object store (recommended: **Cloudflare R2** or **AWS S3**) or attach a single-instance Render Persistent Disk as a temporary workaround.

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
3. **First Super Admin Account:** Public registration is disabled by design (`POST /api/v1/admin/users` requires authentication). Provision the initial `SUPER_ADMIN` user cleanly once via a controlled bootstrap step before opening access, then immediately enroll TOTP MFA on first sign-in.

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
- **SPA fallback:** `/* -> /index.html` (HTTP `200`)
- **Node version:** `22`

### 3.2 Environment Variable

Set in Netlify Site Configuration -> Environment variables:

- `VITE_API_URL=https://<your-render-api-service>.onrender.com/api/v1`

Do **not** place database URLs, session secrets, MFA keys, or SMTP credentials in Netlify environment variables.

---

## 4. Cross-Origin Cookies, CORS & MFA Security Checklist

1. Set Render `CORS_ORIGIN` to the exact Netlify HTTPS origin (e.g., `https://<site>.netlify.app` or `https://app.company.com`).
2. Set `FRONTEND_URL` to the primary frontend URL so password reset emails generate valid links even if `CORS_ORIGIN` lists multiple origins.
3. Cross-site Netlify (`*.netlify.app`) <-> Render (`*.onrender.com`) requests require `SESSION_COOKIE_SAME_SITE=none` and `Secure=true` (automatic defaults when `NODE_ENV=production`).
   - **Browser note:** Safari ITP and strict third-party cookie blockers may reject cookies across distinct root domains (`netlify.app` vs `onrender.com`). Using custom subdomains under your own root domain (e.g., `app.company.com` on Netlify + `api.company.com` on Render) resolves third-party cookie restrictions and allows `SESSION_COOKIE_SAME_SITE=lax`.
4. Confirm host NTP time is accurate (standard on Render) for 6-digit SHA-1 TOTP verification (`TOTP_WINDOW=2`).

---

## 5. Legacy Container Templates (`docker/`)

The `docker/` directory ([api.Dockerfile](../docker/api.Dockerfile), [web.Dockerfile](../docker/web.Dockerfile), and [nginx.conf](../docker/nginx.conf)) holds the original Phase 1 container templates referenced in [ARCHITECTURE.md](./ARCHITECTURE.md) (`web.Dockerfile` copies `docker/nginx.conf`). It is preserved intact for reference, but is **not referenced** by [docker-compose.yml](../docker-compose.yml), [docker-compose.prod.yml](../docker-compose.prod.yml) (which uses [apps/api/Dockerfile](../apps/api/Dockerfile), [apps/web/Dockerfile](../apps/web/Dockerfile), and `infra/nginx/`), or the Render/Netlify blueprints ([render.yaml](../render.yaml), [render.staging.yaml](../render.staging.yaml), [netlify.toml](../netlify.toml)).
