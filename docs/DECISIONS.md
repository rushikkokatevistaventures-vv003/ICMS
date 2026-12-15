# Architecture Decisions, Assumptions & Open Business Decisions

## Integrated Company Management System (ICMS)

**Document Version:** 1.0  
**Purpose:** Record Architecture Decision Records (ADRs), explicit technical assumptions, and unresolved company policy questions requiring business confirmation.

---

## 1. Architecture Decision Records (ADRs)

| ID          | Decision                                                               | Rationale                                                                                                                                                                       | Alternatives Considered                                                                                                                            |
| :---------- | :--------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ADR-001** | **Modular Monolith in pnpm Monorepo**                                  | Matches 4–50+ user scale with strong module boundaries, single ACID transaction scope, and zero microservice network/ops overhead.                                              | Microservices (explicitly prohibited in V1 and unnecessary overhead).                                                                              |
| **ADR-002** | **PostgreSQL-Backed Server-Side Sessions**                             | Keeps infrastructure minimal (PostgreSQL + App + Object Storage) while supporting instant session revocation, auditability, and atomic role/password invalidation.              | Redis session store (adds another stateful service to manage/backup for <50 users; can be swapped behind `SessionStore` interface if ever needed). |
| **ADR-003** | **PostgreSQL Partial Unique Index for Single Active Timer**            | `UNIQUE (employee_id) WHERE ended_at IS NULL` on `time_sessions` prevents race-condition duplicate running timers at the database layer.                                        | Application-level check only (vulnerable to double-click / concurrent request races).                                                              |
| **ADR-004** | **Typed Nullable Foreign Keys on Centralized `approvals`**             | Using `timesheet_submission_id`, `leave_request_id`, and `correction_request_id` preserves true SQL foreign-key integrity instead of untyped polymorphic IDs.                   | Generic `(entity_type, entity_id)` without FK constraints (risks orphaned approval records).                                                       |
| **ADR-005** | **Immutable Original Timestamps + Effective Timestamps on Attendance** | Preserving `original_check_in_at`/`original_check_out_at` alongside `effective_*` columns and `correction_requests` snapshots guarantees zero loss of raw punch history.        | Overwriting timestamps in place (loses auditability).                                                                                              |
| **ADR-006** | **UTC Storage + `Asia/Kolkata` Business Dates**                        | Storing `TIMESTAMPTZ` in UTC avoids DST/server-locale bugs while storing `DATE` columns in `Asia/Kolkata` guarantees consistent daily attendance and Mon–Sun weekly timesheets. | Storing local server time (fragile across cloud regions).                                                                                          |
| **ADR-007** | **Abstracted Storage Provider (`LocalFS` Dev / `S3` Prod)**            | Keeps local Docker setup dependency-free while supporting cloud-native S3/R2 buckets without changing upload/download service logic.                                            | Local disk in production (breaks ephemeral container deployments).                                                                                 |

---

## 2. Explicit Technical Assumptions

1. **Timesheet Workweek:** Weekly timesheets span **Monday 00:00 IST to Sunday 23:59:59 IST** unless configured otherwise via `CompanySetting`.
2. **Incomplete Attendance Trigger:** A scheduled daily job at **00:30 IST** flags any open `AttendanceSession` from prior calendar dates as `isIncomplete = true` without fabricating a check-out time. Attempting to Check In on a new day while a prior day's session is still open will also flag the prior session and notify HR/employee.
3. **One Check-In Session vs. Multiple Breaks:** Standard day models one `AttendanceSession` (Check-in to Check-out) with unlimited `BreakSession` intervals. Schema supports multiple `AttendanceSession` rows per day if an employee leaves and returns later in the same IST day.
4. **Initial Seed Data:** Development seed scripts will create clearly labeled placeholder accounts (e.g., `dev-superadmin@icms.local`, `dev-hr@icms.local`, `dev-pm@icms.local`, `dev-member@icms.local`) for local testing only—never used in production.

---

## 3. Open Business Decisions (Deferred / Pending Confirmation)

These items are intentionally **not hardcoded** in V1 architecture and can be configured once business policies are finalized:

1. **Multi-Project Weekly Timesheet Approval Routing:**
   - _Current Design:_ A `TimesheetSubmission` bundles one week of `WorkLog` entries and routes to the assigned Project Manager (if single-project) or the employee's designated Reporting Manager (if multi-project).
   - _Open Question:_ When an employee logs hours across 2+ projects managed by _different_ Project Managers in the same week, should: (a) the employee's Reporting Manager approve the single weekly submission while PMs have read visibility, or (b) each PM approve only their project's portion before the week locks?
2. **Shift & Attendance Policies (Module 07):**
   - Official shift start/end times, weekly off days (e.g., Saturday/Sunday vs. alternate Saturdays), grace period, late arrival, early departure, and overtime rules remain undecided.
3. **Leave Entitlements (Module 08):**
   - Annual quotas per leave category, monthly/quarterly accrual, carry-forward caps, and encashment policies remain deferred.
4. **Timesheet Targets & Billing Model (Modules 06 & 11):**
   - Daily/weekly target hours (e.g., 40h vs. untracked), time rounding (if ever desired), client billing model (Fixed Price vs. Hourly vs. Retainer), currency/tax (GST) rules, and invoice numbering series remain undecided.
5. **Notification Email Provider (Module 12):**
   - Choice of production SMTP/transactional email provider (e.g., AWS SES, Postmark, Resend, Google Workspace SMTP) when email notifications are enabled.
6. **Production Hosting Environment:**
   - Target cloud vendor (e.g., AWS, DigitalOcean, GCP, Azure, or managed PaaS) and whether internal-only access will also sit behind a VPN or Cloudflare Access / IP allowlist.
