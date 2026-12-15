# ICMS Phase 8 Security, Performance & Production Audit

**Audit Date:** 2026-12-14  
**Scope:** Authentication, MFA & Sessions, RBAC & Data Privacy, Input/File/CSV Safety, Database Constraints, Production Dependencies, and Query Performance

---

## 1. Security Controls Verified

- **Authentication & Sessions:** Argon2id password hashing (`memoryCost: 65536`, `timeCost: 3`), opaque SHA-256 hashed session tokens in `HttpOnly`, `SameSite=Lax`, `Secure` (`NODE_ENV=production`) cookies, 5-attempt failed-login lockout (15m), rate limiting (`@Throttle`), and admin/user session revocation.
- **MFA Architecture:** Configurable via company setting `security.mfa_policy` (`OPTIONAL` default in local dev; `ROLE_BASED` requiring `SUPER_ADMIN` + `HR_ADMIN` in `NODE_ENV=production`). TOTP secrets encrypted at rest with AES-256-GCM (`MFA_ENCRYPTION_KEY`), 8 single-use SHA-256 hashed recovery codes, and safe non-secret diagnostic logging (`AUTH_MFA_*` audit events).
- **RBAC & Privacy Isolation:** Global `SessionAuthGuard` + `PermissionsGuard` enforce route and MFA state access; service-layer policies block Finance from HR private contracts/leave, block non-HR peers from private leave reasons, and isolate project/task visibility.
- **Database Integrity Constraints:** Verified live PostgreSQL constraints including `uq_one_running_timer_per_emp` (prevents duplicate open `time_sessions` per employee) and `chk_approval_no_self_assign` (prevents self-approval at DB level).
- **HTTP & Upload Hardening:** `helmet()`, `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`, reverse proxy `trust proxy` support, `enableShutdownHooks()`, upload MIME/extension validation, and formula-safe CSV quoting (`toCsv`).
- **Audit Redaction:** `AuditService` recursively redacts sensitive keys (`password`, `secret`, `totpSecret`, `recoveryCodes`, `token`, `cookie`).

---

## 2. Production Dependency Audit (`pnpm audit --prod`)

- Upgraded `nodemailer` in `@icms/api` from `6.10.1` to `^10.6.7`, eliminating 22 advisories (`nodemailer` low/moderate/high CVEs).
- **Remaining advisories (`3 high`, `0 critical`, `0 moderate`, `0 low`):**
  1. `zod@3.25.76` (patched in `zod@4.x` major release; constrained collections DoS advisory — mitigated by NestJS DTO validation and bounded query/array limits).
  2. `deepmerge-ts@7.1.5` (`@prisma/config` transitive dependency inside Prisma 6.19.3).
  3. `effect@3.21.0` (`@prisma/config` transitive dependency inside Prisma 6.19.3).

---

## 3. PostgreSQL Query Performance (`EXPLAIN (ANALYZE, BUFFERS)`)

Evaluated against `icms_db`:

- `work_logs` monthly project aggregation (`WHERE work_date BETWEEN ... GROUP BY project_id`): Execution `0.653 ms`.
- `attendance_records` date-range summary: Execution `0.178 ms` via `Bitmap Index Scan on attendance_records_attendance_date_is_incomplete_idx`.
- `approvals` pending inbox lookup (`assigned_approver_id` + `decision = 'PENDING'`): Execution `0.038 ms`.
