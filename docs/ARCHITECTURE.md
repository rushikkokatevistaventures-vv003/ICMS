# System Architecture Document

## Integrated Company Management System (ICMS)

**Document Version:** 1.0  
**Status:** Pending Stage 1 Approval  
**Architecture Style:** Modular Monolith (pnpm Monorepo)

---

## 1. Architectural Overview

ICMS is designed as a **Modular Monolith** deployed as a cohesive web frontend (`apps/web`) and REST API backend (`apps/api`) backed by a single **PostgreSQL** database. This eliminates distributed systems overhead (network serialization, eventual consistency, cross-service transactions) while enforcing strict internal module boundaries so domains remain decoupled and maintainable as the company grows from 4 users to 50+ employees.

```mermaid
flowchart TB
    subgraph Clients["Client Devices (Desktop & Mobile Browsers)"]
        Web["React + Vite SPA\n(apps/web)\nTailwind + shadcn/ui + TanStack Query"]
    end

    subgraph Edge["Cloud Edge / Reverse Proxy"]
        Proxy["HTTPS Reverse Proxy (Nginx / Caddy / Cloud LB)\nTLS Termination + Security Headers"]
    end

    subgraph Backend["NestJS Modular Monolith (apps/api)"]
        AuthGuard["Session AuthGuard + Throttler + RBAC/Policy Guards"]
        subgraph Modules["Domain Modules"]
            M_Auth["Auth & Identity"]
            M_Org["Organization & HR"]
            M_CRM["CRM"]
            M_Proj["Projects"]
            M_Task["Tasks"]
            M_Time["Timesheets & Timer"]
            M_Att["Attendance"]
            M_Leave["Leave"]
            M_App["Approvals"]
            M_Rep["Reports"]
            M_Fin["Finance Foundation"]
            M_Sys["Notifications & Audit"]
        end
        Prisma["Prisma ORM Client"]
    end

    subgraph Data["Persistence & External Services"]
        PG[("PostgreSQL 16\n(Primary Relational Store +\nServer-Side Sessions)")]
        ObjStore[("Object Storage\n(Local Volume Dev / S3 Prod)")]
        Mail["Email Provider\n(SMTP / Mailpit Dev)"]
    end

    Web -->|HTTPS REST + HttpOnly Cookie| Proxy
    Proxy -->|HTTP /api/v1| AuthGuard
    AuthGuard --> Modules
    Modules --> Prisma
    Prisma --> PG
    M_Sys --> Mail
    Modules -->|Signed/Streamed Uploads| ObjStore
```

---

## 2. Repository & Monorepo Structure

```text
icms/
├── apps/
│   ├── web/                        # React + Vite + TypeScript SPA
│   │   ├── src/
│   │   │   ├── app/                # Router, providers, query client, layout shell
│   │   │   ├── components/         # Shared UI primitives (shadcn/ui) & layout widgets
│   │   │   ├── features/           # Feature-sliced UI modules (auth, org, crm, projects, tasks, timesheet, attendance, leave, approvals, reports, finance, settings)
│   │   │   ├── lib/                # API client, timezone formatters (Asia/Kolkata), permission helpers
│   │   │   └── types/              # Frontend-specific UI types
│   │   └── package.json
│   └── api/                        # NestJS + TypeScript REST API
│       ├── prisma/
│       │   ├── schema.prisma       # Unified relational schema
│       │   ├── migrations/         # Versioned SQL migrations
│       │   └── seed.ts             # Dev-only clearly marked seed data & RBAC bootstrap
│       ├── src/
│       │   ├── common/             # Guards, decorators, interceptors, filters, pipes, timezone utils
│       │   ├── config/             # Env validation (Zod/Joi), typed config service
│       │   ├── prisma/             # Global PrismaService & transaction helper
│       │   ├── modules/            # Bounded domain modules (see Section 4)
│       │   ├── app.module.ts
│       │   └── main.ts             # Swagger/OpenAPI setup, helmet, cookie-parser, validation pipe
│       └── package.json
├── packages/
│   └── shared/                     # Shared pure-TS enums, permission keys, date/IST helpers, Zod/type contracts
├── docs/                           # Architecture, SRS, DB, ERD, API, RBAC, UI/UX, Security, Roadmap
├── docker/                         # Dockerfiles & Nginx/reverse-proxy configs
├── .github/workflows/              # CI/CD pipelines (lint, typecheck, test, build)
├── docker-compose.yml              # Local PostgreSQL + Mailpit (+ optional app containers)
├── pnpm-workspace.yaml
└── package.json
```

---

## 3. Frontend Architecture (`apps/web`)

### 3.1 Core Stack & Responsibilities

- **Framework:** React 18+ with Vite and strict TypeScript.
- **Styling & UI:** Tailwind CSS + `shadcn/ui` (Radix UI primitives) for accessible, clean, consistent enterprise components.
- **Routing:** React Router v6/v7 with route-level permission guards (`ProtectedRoute`) and lazy-loaded feature routes.
- **Server State:** TanStack Query (`@tanstack/react-query`) manages API caching, background refetching, optimistic updates (where safe), and cache invalidation.
- **Forms & Validation:** React Hook Form + Zod (reusing shared validation rules from `packages/shared`).
- **UI State:** Minimal React Context for authenticated session user, active permissions, and sidebar/mobile drawer state. No global Redux store is needed because TanStack Query owns server state.

### 3.2 Thin UI Principle

- React components contain **zero business calculations** (e.g., timer elapsed seconds use server `startedAt` + live visual tick only; authoritative duration is always computed and returned by the backend).
- Navigation visibility and UI buttons adapt to the user's permission set returned by `GET /api/v1/auth/me`, while all security enforcement remains strictly server-side.

---

## 4. Backend Architecture (`apps/api`)

### 4.1 Layered Request Lifecycle

1. **HTTP Transport / Reverse Proxy:** Enforces HTTPS, CORS allowlist, security headers.
2. **Global Middleware:** `cookie-parser`, `helmet`, request correlation ID, structured Pino/Nest logger.
3. **Throttling & Auth Guards:**
   - `@nestjs/throttler` rate limiting (stricter limits on `/auth/login`, `/auth/mfa/verify`, `/auth/forgot-password`).
   - `SessionAuthGuard`: Extracts opaque session token from `HttpOnly` cookie, hashes it (SHA-256), validates against PostgreSQL `sessions` table (not expired, not revoked, user active), checks MFA completion state, and attaches `RequestContext` (`userId`, `employeeId`, `roles`, `permissions`, `sessionId`).
   - `PermissionsGuard`: Evaluates `@RequirePermissions(...)` metadata against the user's granted permission keys.
4. **Validation Pipe:** Global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`) validates DTOs via `class-validator` / `class-transformer`.
5. **Thin Controller:** Extracts validated DTO and `CurrentUser` context, invokes service method, returns standardized response envelope.
6. **Domain Service Layer:** Implements all business rules, resource-level authorization checks (e.g., "is user the assigned PM or owner?"), ACID `prisma.$transaction(...)` blocks, and emits internal domain events / audit entries.
7. **Prisma ORM:** Strongly typed database access with explicit field selection (never returning `passwordHash` or `totpSecret`).

### 4.2 Modular Monolith Boundaries

Modules communicate through **explicit exported NestJS service interfaces** or **in-process domain events** (`@nestjs/event-emitter`), never by directly querying another module's internal concern without going through its service contract when business invariants apply.

| Module          | Directory               | Core Responsibility                                                                                      | Inter-Module Dependencies                                 |
| :-------------- | :---------------------- | :------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------- |
| `auth`          | `modules/auth`          | Login, logout, server-side sessions, Argon2id, password reset, TOTP MFA, recovery codes, RBAC evaluation | `users`, `audit`                                          |
| `users`         | `modules/users`         | User accounts, role assignments, admin user provisioning                                                 | `auth`, `audit`                                           |
| `organization`  | `modules/organization`  | Employees, departments, designations, contracts, employee documents                                      | `users`, `storage`, `audit`                               |
| `crm`           | `modules/crm`           | Leads, clients, contacts, requirements, interactions, proposals                                          | `organization`, `audit`                                   |
| `projects`      | `modules/projects`      | Projects, members, milestones, deliverables, project docs                                                | `crm`, `organization`, `audit`                            |
| `tasks`         | `modules/tasks`         | Tasks, assignments, subtasks, dependencies, comments, attachments, status history                        | `projects`, `organization`, `notifications`, `storage`    |
| `timesheets`    | `modules/timesheets`    | Server-authoritative `TimeSession` timer engine, `WorkLog`, `TimesheetSubmission`, locking               | `projects`, `tasks`, `organization`, `approvals`, `audit` |
| `attendance`    | `modules/attendance`    | Manual Check-in/Out, Break sessions, duration calculations, incomplete flagging, holiday awareness       | `organization`, `approvals`, `notifications`, `audit`     |
| `leave`         | `modules/leave`         | Leave requests, categories, half/full day, leave calendar, cancellations                                 | `organization`, `approvals`, `notifications`, `audit`     |
| `approvals`     | `modules/approvals`     | Unified approval routing, self-approval block, fallback routing, correction requests, history            | `organization`, `projects`, `notifications`, `audit`      |
| `reports`       | `modules/reports`       | Read-only aggregations across work logs, attendance, leave, tasks, projects                              | `timesheets`, `attendance`, `leave`, `projects`, `tasks`  |
| `finance`       | `modules/finance`       | Project budgets, expenses, billing configs, quotations, invoices, payments (foundation)                  | `projects`, `crm`, `storage`, `audit`                     |
| `notifications` | `modules/notifications` | In-app notifications, pluggable email provider, scheduled reminders                                      | `organization`                                            |
| `audit`         | `modules/audit`         | Append-only audit logging across sensitive actions                                                       | `prisma`                                                  |
| `storage`       | `modules/storage`       | Abstracted file upload/download with MIME/size validation (Local FS dev / S3 prod)                       | `config`                                                  |
| `settings`      | `modules/settings`      | `CompanySetting` key-value configuration, system health endpoint                                         | `audit`                                                   |

---

## 5. Database & Data Integrity Strategy

- **Engine:** PostgreSQL 16 via Prisma ORM.
- **Sessions in PostgreSQL:** Rather than adding Redis in V1 for 4–50 users, server-side sessions are stored in the indexed `sessions` table. This enables transactional session revocation on password reset/role change/admin disablement with zero additional infrastructure.
- **Single Active Timer Guarantee:** Enforced via PostgreSQL partial unique index on `time_sessions (employee_id) WHERE ended_at IS NULL`.
- **UTC Internally, `Asia/Kolkata` Display:** All timestamps use `TIMESTAMPTZ` in UTC. Calendar dates (`attendanceDate`, `weekStartDate`, `leaveDate`, `holidayDate`) use `DATE` columns anchored to `Asia/Kolkata` business dates.
- **Historical Data Preservation:** Soft-deactivation (`status`, `isActive`, `archivedAt`) replaces hard deletes on core business entities (`Employee`, `Client`, `Project`, `WorkLog`, `AttendanceRecord`). Original timestamps in attendance/timesheets are never overwritten silently.

---

## 6. Authentication & Authorization Architecture

- **Authentication Flow:**
  1. `POST /api/v1/auth/login` verifies email + Argon2id password hash.
  2. If MFA is enabled on the user: creates a `PARTIAL_MFA` short-lived session (e.g., 5 mins) and returns `{ mfaRequired: true }`; user must verify TOTP or recovery code at `POST /api/v1/auth/mfa/verify` to upgrade the session to `AUTHENTICATED`.
  3. If MFA is **required by role** (`SUPER_ADMIN`) and not yet enrolled: creates a `MFA_SETUP_REQUIRED` restricted session allowing only MFA enrollment endpoints (`/auth/mfa/setup`, `/auth/mfa/enable`) until TOTP is verified.
  4. Cookie settings: `HttpOnly`, `SameSite=Lax`, `Secure=true` (in production HTTPS), `Path=/`.
- **Authorization (RBAC + Policy Layer):**
  - Coarse-grained: `@RequirePermissions('timesheets:approve')` checked by `PermissionsGuard`.
  - Fine-grained (Resource-level): Executed inside service methods (e.g., `ProjectAccessPolicy`, `EmployeePrivacyPolicy`, `ApprovalAuthorityPolicy`). A `PROJECT_MANAGER` can only view/approve resources belonging to projects where they are the assigned manager/member.

---

## 7. Deployment Architecture

### 7.1 Local Development

- `docker-compose.yml` runs `postgres:16-alpine` and `axllent/mailpit` (SMTP capture UI).
- `apps/api` and `apps/web` run natively via `pnpm` with hot reload (or optionally in Docker).

### 7.2 Cloud Production Deployment

- Single cloud VM / managed container service (e.g., Docker Compose behind Caddy/Nginx, or managed App Platform + Managed PostgreSQL).
- **HTTPS:** Mandatory TLS 1.2/1.3 termination at reverse proxy; HSTS enabled.
- **Internal Access Restriction:** Application runs on a private/authenticated corporate URL; optional IP allowlisting / VPN / Cloudflare Access layer can sit in front without changing application auth.
- **Backups:** Automated daily `pg_dump` encrypted snapshots pushed to off-host object storage with 30-day retention.
- **CI/CD (GitHub Actions):**
  - On PR/Push: `pnpm install --frozen-lockfile`, lint, typecheck, Prisma schema validation, unit & integration tests (against ephemeral Postgres service container), production build check.
  - On release tag / main merge: build Docker images, run `prisma migrate deploy`, rolling restart with `/api/v1/health` readiness check.

---

## 8. Technology Stack Assessment

The approved stack (React, Vite, Tailwind, shadcn/ui, React Router, TanStack Query, NestJS, Prisma, PostgreSQL, pnpm monorepo, Docker, GitHub Actions) is **100% aligned** with the requirements. No stack changes are proposed.

**Minor Supporting Library Additions (within approved stack):**

- `argon2` (Node native binding for Argon2id password hashing)
- `otplib` + `qrcode` (RFC 6238 TOTP MFA generation/verification)
- `zod` (Shared schema definitions in `packages/shared`)
- `@nestjs/schedule` (Internal cron for incomplete attendance flagging & deadline reminders)
- `@nestjs/throttler` (Login & sensitive endpoint rate limiting)
- `nodemailer` (Configurable SMTP transport behind notification interface)
