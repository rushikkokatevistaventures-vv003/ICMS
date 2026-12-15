# Development Roadmap & Testing Strategy

## Integrated Company Management System (ICMS)

**Document Version:** 1.0  
**Execution Rule:** Stage 2 phases are executed sequentially and gated by tests and verification reports after Stage 1 approval.

---

## 1. Stage 2 Phased Execution Plan

### Phase 1: Project Foundation

- **Objectives:** Initialize Git repo & `pnpm` monorepo (`apps/web`, `apps/api`, `packages/shared`); configure TypeScript, ESLint, Prettier; scaffold NestJS + Swagger + Helmet + Config validation; scaffold React + Vite + Tailwind + shadcn/ui + React Router + TanStack Query; create `docker-compose.yml` (PostgreSQL 16 + Mailpit); author complete Prisma schema & initial migration; configure Vitest/Jest + Supertest test harness; configure GitHub Actions CI workflow.
- **Exit Criteria:** `docker compose up -d` starts Postgres cleanly; `prisma migrate dev` succeeds; `/api/v1/health` returns 200; frontend shell renders; CI lint/typecheck/build/test green.

### Phase 2: Authentication, Security & Organization

- **Objectives:** Implement Argon2id auth, server-side `Session` cookies, password reset flow, TOTP MFA (mandatory enforcement for `SUPER_ADMIN`, optional for other roles, recovery codes), RBAC guards, `audit` logging, admin user provisioning, plus `Employee`, `Department`, `Designation`, `EmploymentContract`, `EmployeeDocument` (local storage adapter).
- **Dependencies:** Phase 1.
- **Exit Criteria:** RBAC negative tests verify employees cannot access HR private data or admin endpoints; MFA mandatory flow enforced in integration tests; seed script creates dev-only bootstrap users/roles.

### Phase 3: CRM and Project Management

- **Objectives:** Implement `Lead` pipeline + transactional lead-to-client conversion, `Client`, `ClientContact`, `Interaction` (with follow-up reminders), `Project`, `ProjectMember`, `Milestone`, `Deliverable`, `ProjectDocument`.
- **Dependencies:** Phase 2 (`Employee` & RBAC).
- **Exit Criteria:** Project scoping verified (employees only see assigned projects; PMs only manage assigned projects).

### Phase 4: Task Management

- **Objectives:** Implement `Task`, `TaskAssignment`, subtasks (`parentTaskId`), `TaskDependency` (with DAG cycle detection), `TaskComment`, `TaskAttachment`, `TaskStatusHistory`, Kanban board UI, List view, My Tasks, Project Tasks, Overdue Tasks.
- **Dependencies:** Phase 3 (`Project`).
- **Exit Criteria:** Status transitions append `TaskStatusHistory`; cyclic dependency creation returns `400`; Kanban drag-and-drop persists column & position.

### Phase 5: Timesheets, Attendance, Leave & Centralized Approvals

- **Objectives:** Implement server-authoritative `TimeSession` timer engine (Start/Pause/Resume/Stop + partial unique constraint), manual `WorkLog`, `TimesheetSubmission` (weekly IST bundling & locking), `AttendanceRecord` / `AttendanceSession` / `BreakSession` (Check-in/Out, multiple breaks, IST incomplete-day flagging job, correction workflow preserving originals), `LeaveRequest` / `LeaveType` / `Holiday` / Leave Calendar, centralized `Approval` engine (no self-approval, manager/HR fallback routing), and in-app `Notification` triggers.
- **Dependencies:** Phase 2, Phase 3, Phase 4.
- **Exit Criteria:** Concurrent timer start returns `409`; approved timesheet rejects direct edits; attendance duration math verified to exact second; self-approval blocked by both service & DB check constraint; manager/HR self-submission routes to alternate reviewer.

### Phase 6: Dashboards, Reports & Analytics

- **Objectives:** Implement permission-adaptive Dashboards (Employee, HR/Admin, PM, Super Admin), operational reports (work summary, project/client hours, attendance, leave, workload, estimated vs. actual), weekly/monthly IST filters, and CSV export.
- **Dependencies:** Phase 4 & Phase 5.
- **Exit Criteria:** Scope isolation verified on all report endpoints; CSV export respects caller's role scope.

### Phase 7: Finance Foundation

- **Objectives:** Implement `BillingConfiguration`, `ProjectBudget`, `Expense` (with receipt upload), `Quotation`, `Invoice`, `Payment` structures and UI foundation with clear "Configurable / Policy Pending" indicators; enforce Finance vs. HR privacy boundary.
- **Dependencies:** Phase 3 (`Client`, `Project`), Phase 5 (`WorkLog` billable hours).
- **Exit Criteria:** `FINANCE` role can manage finance records and view billable project summaries while receiving `403` on HR private employee/leave/attendance endpoints.

### Phase 8: Production Readiness & Deployment

- **Objectives:** Expand E2E Playwright/API test suite, security audit & dependency scan, load/query check (`EXPLAIN ANALYZE` on reporting queries), production Dockerfiles & reverse proxy TLS config, automated PostgreSQL backup/restore scripts, structured logging/health checks, final documentation sync.
- **Dependencies:** Phases 1–7.
- **Exit Criteria:** Full CI/CD pipeline green; backup & restore tested; security checklist verified.

---

## 2. Testing Strategy

| Test Layer                          | Tooling                                              | Scope & Focus                                                                                                                                                                                              |
| :---------------------------------- | :--------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Unit Tests**                      | Jest / Vitest                                        | Duration math (attendance net seconds, timer seconds), IST week boundary helpers, DAG dependency cycle detector, approval routing & fallback logic.                                                        |
| **Integration Tests**               | Jest + Supertest + Test PostgreSQL DB                | Full HTTP request -> Guard -> Service -> Prisma -> Postgres checks: concurrent timer `409`, locked timesheet rejection, RBAC cross-tenant/privacy `403` tests, self-approval DB constraint test, MFA flow. |
| **Frontend Component / Hook Tests** | Vitest + React Testing Library                       | Permission-gated nav rendering, form Zod validation, timer display drift calculation.                                                                                                                      |
| **End-to-End Smoke Tests**          | Playwright (Phase 8)                                 | Login + MFA -> Check-In -> Start/Stop Timer -> Submit Timesheet -> PM Approve -> Verify Locked.                                                                                                            |
| **Static Checks (CI)**              | TypeScript `tsc --noEmit`, ESLint, `prisma validate` | Zero type errors, strict linting, schema consistency on every PR.                                                                                                                                          |
