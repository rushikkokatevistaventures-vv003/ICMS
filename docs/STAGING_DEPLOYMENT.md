# ICMS Staging Deployment Guide (Render + Netlify)

This runbook prepares an **isolated staging environment** on Render and Netlify using `[DEMO]` sample data only while preserving the production security baseline (`NODE_ENV=production`, RBAC, rate limiting, `ROLE_BASED` MFA, and disabled Swagger).

---

## 1. Staging Architecture & Production Isolation

| Component          | Production ([render.yaml](../render.yaml)) | Staging ([render.staging.yaml](../render.staging.yaml)) | Isolation Guarantee                                                                                                                             |
| :----------------- | :----------------------------------------- | :------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL**     | `icms-postgres` (`icms_db`)                | `icms-postgres-staging` (`icms_staging_db`)             | Completely separate Render Postgres instance and `DATABASE_URL`                                                                                 |
| **Backend API**    | `icms-api`                                 | `icms-api-staging`                                      | Separate Render Web Service, `SESSION_SECRET`, and `MFA_ENCRYPTION_KEY`                                                                         |
| **Session Cookie** | `icms_sid`                                 | `icms_staging_sid`                                      | Prevents staging cookies from colliding with production sessions                                                                                |
| **Frontend Site**  | Production Netlify site                    | Separate Netlify staging site                           | Separate `VITE_API_URL` targeting `https://<staging-api>.onrender.com/api/v1`                                                                   |
| **Sample Data**    | Disabled (`SEED_DEV_DATA` unset)           | Enabled (`APP_ENV=staging`, `SEED_DEV_DATA=true`)       | [seed.ts](../apps/api/prisma/seed.ts) refuses sample data unless `APP_ENV=staging` (or non-production dev) and requires `STAGING_SEED_PASSWORD` |

---

## 2. Authentication, Access Protection & Production Security Parity

Staging runs with `NODE_ENV=production` and `APP_ENV=staging`, preserving production security controls:

- **No unauthenticated API access:** [SessionAuthGuard](../apps/api/src/common/guards/session-auth.guard.ts) and [PermissionsGuard](../apps/api/src/common/guards/permissions.guard.ts) protect every module endpoint globally (`@Public()` applies strictly to `/auth/login`, `/auth/password/forgot`, `/auth/password/reset`, `/health`, `/health/live`).
- **Swagger UI disabled:** `/api/docs` is disabled when `NODE_ENV=production`.
- **Mandatory MFA for privileged roles:** `MFA_ENFORCEMENT_MODE=role_based` enforces TOTP MFA enrollment and challenge for `SUPER_ADMIN` and `HR_ADMIN`.
- **Cross-origin cookie security:** `SESSION_COOKIE_SAME_SITE=none`, `Secure=true`, `HttpOnly=true`, `TRUST_PROXY=true`, and strict `CORS_ORIGIN`.
- **Additional SPA perimeter option (recommended):** Enable **Netlify Site Access Control / Password Protection** on the staging Netlify site so unauthenticated visitors cannot load the client UI bundle either.

---

## 3. Initial Super Admin & Sample Accounts (Staging)

Staging uses `pnpm --filter @icms/api db:seed` on boot (configured in [render.staging.yaml](../render.staging.yaml)) with:

- `NODE_ENV=production`
- `APP_ENV=staging`
- `SEED_DEV_DATA=true`
- `STAGING_SEED_PASSWORD` _(>= 12 characters, set manually in Render Dashboard — never hardcoded or committed)_

### Seeded Staging Test Accounts

All seeded accounts use the password you supply in `STAGING_SEED_PASSWORD`:

| Role(s)                       | Email                       | Employee Code | MFA Requirement on Staging                     |
| :---------------------------- | :-------------------------- | :------------ | :--------------------------------------------- |
| `SUPER_ADMIN`                 | `dev-admin@icms.local`      | `DEV-EMP-001` | **Mandatory TOTP enrollment on first sign-in** |
| `HR_ADMIN`, `EMPLOYEE`        | `dev-hr@icms.local`         | `DEV-EMP-002` | **Mandatory TOTP enrollment on first sign-in** |
| `PROJECT_MANAGER`, `EMPLOYEE` | `dev-pm@icms.local`         | `DEV-EMP-005` | Optional                                       |
| `EMPLOYEE` _(Full-time)_      | `dev-engineer@icms.local`   | `DEV-EMP-003` | Optional                                       |
| `EMPLOYEE` _(Intern)_         | `dev-intern@icms.local`     | `DEV-EMP-004` | Optional                                       |
| `EMPLOYEE` _(Freelancer)_     | `dev-freelancer@icms.local` | `DEV-EMP-007` | Optional                                       |
| `FINANCE`                     | `dev-finance@icms.local`    | `DEV-EMP-006` | Optional                                       |

> [!NOTE]
> On the first staging login as `dev-admin@icms.local` (`SUPER_ADMIN`) or `dev-hr@icms.local` (`HR_ADMIN`), ICMS enters `MFA_SETUP_REQUIRED` and prompts to scan the authenticator QR code, verify a 6-digit TOTP code, and save the 8 one-time recovery codes before accessing the application.

---

## 4. Email Delivery Options for Staging

1. **Safe No-Op Mode (Default in [render.staging.yaml](../render.staging.yaml)):**
   - Set `MAIL_PROVIDER=noop`. Password reset requests succeed without throwing SMTP errors and log only that email delivery is disabled (reset tokens and URLs are **never** logged).
2. **Sandbox SMTP Capture (Optional, e.g. Mailtrap Email Testing):**
   - Set `MAIL_PROVIDER=smtp`, `SMTP_HOST=sandbox.smtp.mailtrap.io`, `SMTP_PORT=587` (or `2525`), `SMTP_SECURE=false`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM=staging-noreply@example.invalid` in Render staging env vars to inspect password reset links safely without emailing real inboxes.

---

## 5. Temporary Local File Storage & Limitations

- Staging keeps `STORAGE_DRIVER=local` (`STORAGE_LOCAL_DIR=./uploads`) strictly for **temporary sample-data testing**.
- **Limitation:** Render Web Services use an ephemeral container filesystem; uploaded employee documents, project documents, task attachments, and expense receipts are **lost on every redeploy, restart, or sleep cycle**.
- **Object Storage Status:** Cloudflare R2 / AWS S3 integration is intentionally deferred and will not be added without explicit approval.

---

## 6. Deployment & Verification Steps

1. Push repository commits to a private Git repository (ensure `.env` and `backups/` remain ignored).
2. In **Render Dashboard**, deploy using [render.staging.yaml](../render.staging.yaml) (or create `icms-postgres-staging` + `icms-api-staging` manually) and fill `sync: false` environment variables (`STAGING_SEED_PASSWORD`, `SESSION_SECRET`, `MFA_ENCRYPTION_KEY`, `CORS_ORIGIN`, `FRONTEND_URL`).
3. In **Netlify Dashboard**, create a separate site from the same repository using [netlify.toml](../netlify.toml) and set:
   - `NODE_VERSION=22`
   - `VITE_API_URL=https://<your-staging-api>.onrender.com/api/v1`
4. Verify after deployment:
   - `GET https://<staging-api>/api/v1/health` -> HTTP `200`, `database: "up"`
   - `GET https://<staging-api>/api/docs` -> HTTP `404` (Swagger disabled)
   - `POST /api/v1/auth/login` with `dev-admin@icms.local` -> `MFA_SETUP_REQUIRED` -> complete TOTP QR setup -> dashboard loads
   - Verify role isolation (`dev-engineer@icms.local` blocked from `/admin/users` and `/finance/*`; `dev-finance@icms.local` blocked from HR private contracts/leave)
   - Exercise CRM -> Project -> Task -> Timer -> Attendance -> Leave -> Approval -> Finance invoice/payment workflows using `[DEMO]` data.
