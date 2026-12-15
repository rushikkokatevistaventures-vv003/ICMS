# Security Architecture & Hardening Specification

## Integrated Company Management System (ICMS)

**Document Version:** 1.0  
**Threat Model Focus:** Internal SaaS holding PII, employment contracts, compensation, client data, and operational records.

---

## 1. Authentication & Credential Security

1. **No Public Registration:** Users are provisioned solely by `SUPER_ADMIN` (`POST /api/v1/admin/users`). First-time login enforces password change (`mustChangePassword = true`).
2. **Password Hashing:** `argon2` using **Argon2id** (`memoryCost: 65536` KiB, `timeCost: 3`, `parallelism: 1`). Minimum password policy: 12+ characters (allow passphrases), checked against common password lists.
3. **Password Reset:**
   - Generates 32-byte cryptographically random token (`crypto.randomBytes(32).toString('hex')`).
   - Only its **SHA-256 hash** is stored in `password_reset_tokens`.
   - Expires in **15 minutes**, strictly single-use (`used_at` set inside DB transaction).
   - Resetting a password immediately revokes **all active sessions** for that user.
   - `POST /auth/password/forgot` always returns generic `200 OK` to prevent user email enumeration.

---

## 2. Multi-Factor Authentication (TOTP MFA)

1. **Enforcement Policy (Environment & Company Configurable):**
   - **Development Default (`NODE_ENV !== 'production'`):** Optional across all roles so developers and administrators can sign in with email and password unless they enable MFA on their account or configure stricter enforcement in `security.mfa_policy`.
   - **Production Default (`NODE_ENV === 'production'`):** `ROLE_BASED` enforcement requiring `SUPER_ADMIN` and `HR_ADMIN` (`MFA_SETUP_REQUIRED` restricts API access exclusively to `/auth/mfa/setup`, `/auth/mfa/enable`, `/auth/logout`, `/auth/me`). Overrideable via `CompanySetting` (`key = 'security.mfa_policy'`).
   - **Accounts with MFA Enabled:** Any account with `mfaConfiguration.isEnabled = true` must always complete second-factor TOTP or recovery-code verification (`PARTIAL_MFA`) regardless of environment policy.
2. **TOTP Implementation:** RFC 6238 (`otplib`), SHA1, 30-second step, 6 digits, ±2 steps clock-skew tolerance by default (configurable via `TOTP_WINDOW`, 1–3 steps), plus verification rate-limiting (5 attempts per minute).
3. **Secret Storage:** TOTP Base32 secret is encrypted at rest using **AES-256-GCM** with an application-level `MFA_ENCRYPTION_KEY` environment secret before persisting to `mfa_configurations.totp_secret_encrypted`.
4. **Recovery Codes:** 8 single-use recovery codes generated upon MFA enablement; displayed once to the user; stored hashed (SHA-256 + per-user salt / Argon2id) with individual `usedAt` timestamps.

---

## 3. Server-Side Sessions & Cookies

1. **Opaque Session Tokens:** Session cookie `icms_sid` holds a 32-byte CSPRNG token; database `sessions.token_hash` stores its SHA-256 digest. Compromise of DB read backup cannot directly impersonate live cookies.
2. **Cookie Attributes:**
   - `HttpOnly: true` (blocks XSS `document.cookie` access)
   - `Secure: true` in production (`NODE_ENV === 'production'`, HTTPS required)
   - `SameSite: 'lax'` (mitigates CSRF on state-changing cross-site requests)
   - `Path: '/'`
3. **Session Lifecycle:**
   - Idle timeout: 12 hours; Absolute max lifetime: 7 days.
   - Automatic server-side revocation on: logout, password change/reset, account disablement, or role modification.
   - Users can view and revoke their own active sessions; `SUPER_ADMIN` can force-revoke any user's sessions.
4. **Future SSO Readiness:** Auth module isolates credential/MFA verification behind an `AuthIdentityService`, allowing OIDC/SAML providers to plug into the same server-side `Session` issuance pipeline later without touching downstream guards.

---

## 4. Access Control & Input Validation

1. **Deny-by-Default:** Global `SessionAuthGuard` protects all routes by default; public endpoints (`/auth/login`, `/auth/password/forgot`, `/auth/password/reset`, `/health`) must be explicitly decorated `@Public()`.
2. **Dual-Layer Authorization:**
   - Layer 1: `@RequirePermissions(...)` guard verifies RBAC permission keys.
   - Layer 2: Domain policy services verify record ownership, project membership, HR privacy boundaries, and non-self-approval invariants.
3. **Strict DTO Validation:** NestJS global `ValidationPipe` with `whitelist: true` and `forbidNonWhitelisted: true` strips/rejects unexpected properties (prevents mass-assignment attacks such as injecting `status: 'APPROVED'` or `role: 'SUPER_ADMIN'`).
4. **SQL Injection & XSS Prevention:** Parameterized Prisma ORM queries everywhere; React escapes output by default; API sets `Content-Security-Policy` and `X-Content-Type-Options: nosniff` via `helmet`.

---

## 5. Rate Limiting & Brute-Force Protection

- **Global API Throttle:** 120 requests / minute per IP.
- **Auth Sensitive Routes (`/auth/login`, `/auth/mfa/verify`, `/auth/password/forgot`):** 5 attempts / minute per IP + account-level lockout (`failed_login_attempts >= 5` locks account for 15 minutes and logs security audit event).

---

## 6. File Upload Security

Applies to `EmployeeDocument`, `ProjectDocument`, `TaskAttachment`, and `Expense` receipts:

1. **Allowlisted MIME Types & Magic-Byte Validation:** Only `application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `text/plain`, `.docx/.xlsx` (strictly validated on server; never trust `Content-Type` header alone). Block `.html`, `.svg`, `.js`, executables to prevent stored XSS.
2. **Size Limits:** Default max 10 MB per file.
3. **Isolated Storage Keys:** Files saved under server-generated UUID keys outside web root; never use user-supplied filenames on disk.
4. **Authorized Streaming Downloads:** Files are never served via unauthenticated public URLs; API authorizes caller against the parent resource and streams with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.

---

## 7. Audit Logging & Sensitive Data Handling

- **Audit Coverage:** Auth events (login success/fail, lockouts, MFA setup/verify, password reset), RBAC changes, user status changes, employee creation/contract edits, timesheet/leave/attendance approvals & rejections, correction requests, and finance mutations.
- **Secret Redaction:** Passwords, tokens, TOTP secrets, and cookies are scrubbed before writing `audit_logs` or application logs.
- **Transport & Secrets Management:** TLS 1.2/1.3 in production; secrets injected via runtime environment variables / secret manager—never committed to Git (`.env` in `.gitignore`, `.env.example` template only).
