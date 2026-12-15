# ICMS Production Environment Specification (Render & Netlify)

Do **not** commit production secrets to Git, `.env`, [render.yaml](../render.yaml), or [netlify.toml](../netlify.toml). Configure all secret values exclusively in Render Dashboard / Secret Files and Netlify Site Environment Settings.

---

## 1. Render Web Service Environment Variables (`@icms/api`)

Validated on startup by [env.schema.ts](../apps/api/src/config/env.schema.ts). In `NODE_ENV=production`, placeholder secrets (`replace-with...`) cause immediate startup failure.

| Variable                   | Required    | Production Value / Example                    | Sensitive | Purpose                                                                                          |
| :------------------------- | :---------- | :-------------------------------------------- | :-------- | :----------------------------------------------------------------------------------------------- |
| `NODE_VERSION`             | Yes         | `22`                                          | No        | Matches `engines.node >= 22.0.0` on Render                                                       |
| `NODE_ENV`                 | Yes         | `production`                                  | No        | Enforces HTTPS cookie `Secure`, disables Swagger UI (`/api/docs`), sets default `ROLE_BASED` MFA |
| `PORT`                     | Auto        | _(Injected by Render)_                        | No        | Render binds traffic to `process.env.PORT`; NestJS listens on `0.0.0.0:$PORT`                    |
| `DATABASE_URL`             | Yes         | _(Prisma Postgres pooled URL)_                | **Yes**   | Pooled PostgreSQL runtime connection (`pooled.db.prisma.io`)                                     |
| `DIRECT_URL`               | Yes         | _(Prisma Postgres direct URL)_                | **Yes**   | Direct PostgreSQL connection for `prisma migrate deploy` and `pg_dump`                           |
| `CORS_ORIGIN`              | Yes         | `https://your-site.netlify.app`               | No        | Comma-separated allowed frontend origin(s) for credentialed CORS                                 |
| `FRONTEND_URL`             | Recommended | `https://your-site.netlify.app`               | No        | Canonical URL used in single-use password reset email links                                      |
| `TRUST_PROXY`              | Yes         | `true`                                        | No        | Enables Express `trust proxy = 1` behind Render TLS proxy for `req.ip` & rate limiting           |
| `APP_TIMEZONE`             | Yes         | `Asia/Kolkata`                                | No        | IST business timezone for attendance dates, timesheet weeks, and reports                         |
| `SESSION_SECRET`           | Yes         | _(>= 32-char CSPRNG string)_                  | **Yes**   | Server session security secret (`openssl rand -hex 32`)                                          |
| `MFA_ENCRYPTION_KEY`       | Yes         | _(>= 32-char CSPRNG string)_                  | **Yes**   | AES-256-GCM encryption key source for TOTP secrets (`openssl rand -hex 32`)                      |
| `SESSION_COOKIE_NAME`      | No          | `icms_sid`                                    | No        | HttpOnly session cookie identifier                                                               |
| `SESSION_COOKIE_SAME_SITE` | Yes         | `none` _(or `lax` with shared custom domain)_ | No        | `none` (+ `Secure=true`) required for `*.netlify.app` -> `*.onrender.com`                        |
| `SESSION_IDLE_HOURS`       | No          | `12`                                          | No        | Idle session expiration window (hours)                                                           |
| `SESSION_MAX_DAYS`         | No          | `7`                                           | No        | Absolute authenticated session lifetime (days)                                                   |
| `TOTP_WINDOW`              | No          | `2`                                           | No        | Permitted TOTP step drift (`1..3`, 30s intervals)                                                |
| `MFA_ENFORCEMENT_MODE`     | No          | `role_based`                                  | No        | Environment fallback MFA policy (`SUPER_ADMIN` + `HR_ADMIN` required)                            |
| `MAIL_PROVIDER`            | Yes         | `smtp`                                        | No        | Notification email driver (`smtp` or `noop`)                                                     |
| `SMTP_HOST`                | If `smtp`   | `smtp.provider.com`                           | No        | Production transactional SMTP host (Render blocks outbound unauthenticated port 25; use 587/465) |
| `SMTP_PORT`                | If `smtp`   | `587` _(or `465`)_                            | No        | SMTP submission/TLS port                                                                         |
| `SMTP_SECURE`              | If `smtp`   | `false` for `587` STARTTLS / `true` for `465` | No        | Implicit TLS toggle                                                                              |
| `SMTP_USER`                | If `smtp`   | _(Provider SMTP username)_                    | **Yes**   | SMTP authentication user                                                                         |
| `SMTP_PASS`                | If `smtp`   | _(Provider SMTP password/API key)_            | **Yes**   | SMTP authentication secret                                                                       |
| `SMTP_FROM`                | If `smtp`   | `no-reply@yourcompany.com`                    | No        | Verified sender email address                                                                    |
| `STORAGE_DRIVER`           | Yes         | `s3`                                          | No        | Enforced as `s3` in `NODE_ENV=production` (ephemeral `local` forbidden)                          |
| `S3_ENDPOINT`              | Yes         | `https://s3.us-east-005.backblazeb2.com`      | No        | Backblaze B2 S3-compatible HTTPS endpoint (`YOUR_REGION` rejected)                               |
| `S3_REGION`                | Yes         | `us-east-005`                                 | No        | Backblaze B2 bucket region matching `S3_ENDPOINT`                                                |
| `S3_BUCKET`                | Yes         | `icms-company-files`                          | No        | Private Backblaze B2 bucket name                                                                 |
| `S3_ACCESS_KEY_ID`         | Yes         | _(Backblaze B2 keyID)_                        | **Yes**   | Restricted Backblaze B2 Read/Write application keyID                                             |
| `S3_SECRET_ACCESS_KEY`     | Yes         | _(Backblaze B2 applicationKey)_               | **Yes**   | Restricted Backblaze B2 applicationKey                                                           |
| `S3_FORCE_PATH_STYLE`      | No          | `true`                                        | No        | Path-style S3 URLs for Backblaze B2 compatibility                                                |
| `MAX_UPLOAD_BYTES`         | No          | `10485760`                                    | No        | Max upload size (10 MiB default)                                                                 |

---

## 2. Netlify Frontend Environment Variables (`@icms/web`)

Configure in **Netlify -> Site Configuration -> Environment variables**:

| Variable       | Required | Production Value / Example             | Notes                                                                                                                     |
| :------------- | :------- | :------------------------------------- | :------------------------------------------------------------------------------------------------------------------------ |
| `NODE_VERSION` | Yes      | `22`                                   | Also pinned in [netlify.toml](../netlify.toml)                                                                            |
| `VITE_API_URL` | Yes      | `https://icms-api.onrender.com/api/v1` | Consumed at Vite build time in [api-client.ts](../apps/web/src/lib/api-client.ts); origin-only URLs auto-append `/api/v1` |

> [!CAUTION]
> Never prefix server secrets with `VITE_` and never copy `DATABASE_URL`, `SESSION_SECRET`, `MFA_ENCRYPTION_KEY`, or `SMTP_PASS` into Netlify environment variables. Vite embeds all `VITE_*` variables into client-side JavaScript bundles.

---

## 3. Secret Generation Commands

Run locally when populating Render Dashboard secrets:

```sh
openssl rand -hex 32   # Use once for SESSION_SECRET
openssl rand -hex 32   # Use once (distinct value) for MFA_ENCRYPTION_KEY
```

---

## 4. Development vs. Production Separation

- Local development uses [docker-compose.yml](../docker-compose.yml) PostgreSQL (`localhost:5432`) and Mailpit (`localhost:1025`/`8025`), `NODE_ENV=development`, `SESSION_COOKIE_SAME_SITE=lax`, and optional MFA (`security.mfa_policy` / `MFA_ENFORCEMENT_MODE=optional`).
- Production uses Render Managed PostgreSQL (`DATABASE_URL`), transactional SMTP (`MAIL_PROVIDER=smtp`), `NODE_ENV=production`, `TRUST_PROXY=true`, `SESSION_COOKIE_SAME_SITE=none` (with `Secure=true`), and mandatory MFA for `SUPER_ADMIN` and `HR_ADMIN`.
