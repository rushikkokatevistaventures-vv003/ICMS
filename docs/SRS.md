# Software Requirements Specification (SRS)

## Integrated Company Management System (ICMS)

**Document Version:** 1.0  
**Status:** Pending Stage 1 Approval  
**Target Timezone:** UTC (Storage) / Asia/Kolkata (Display & Business Day Boundaries)

---

## 1. Introduction

### 1.1 Purpose

This Software Requirements Specification (SRS) defines the functional, non-functional, security, and operational requirements for the **Integrated Company Management System (ICMS)**—an internal operations management platform for a software development company.

### 1.2 Scope

ICMS unifies ten core operational domains into a single modular monolith:

1. Organization and Employee Management
2. Human Resource Management (Leave & Employment Records)
3. Client Relationship Management (CRM)
4. Project Management
5. Task and Work Management
6. Timesheet and Time Tracking
7. Office Attendance
8. Centralized Approval Management
9. Reports and Analytics
10. Finance and Commercial Management Foundation
11. Notifications and Audit Logging

Version 1 (V1) is strictly **internal-only** (no external client portal or public self-registration).

### 1.3 Organizational Context & Scale

- **Initial Users:** 3 working members + 1 HR/Admin user (4 initial active users).
- **Workforce Mix:** `FULL_TIME`, `INTERN`, and `FREELANCER` managed in a unified employee directory.
- **Working Model:** Office-based working arrangement; cloud-hosted; accessible on desktop and mobile browsers.
- **Scalability Target:** Support growth to 20–50+ employees without architectural redesign.
- **Deferred / Undecided Policies:** Shift timings, weekly working days, grace periods, late/early/overtime rules, leave accrual/carry-forward/encashment/balances, required working-hour targets, time rounding, and final client billing models are intentionally **not hardcoded**.

---

## 2. User Roles & Personas

| Role                | Code              | Primary Responsibilities                                                                                                                                |
| :------------------ | :---------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Super Admin**     | `SUPER_ADMIN`     | Full system configuration, user provisioning, role assignment, system health, audit logs, and fallback approval authority.                              |
| **HR / Admin**      | `HR_ADMIN`        | Employee lifecycle, contracts/documents, attendance oversight & corrections, leave approvals, holiday calendar, organization-wide timesheet visibility. |
| **Project Manager** | `PROJECT_MANAGER` | Assigned project delivery, milestones, deliverables, team allocation, task management, weekly timesheet approvals for assigned projects.                |
| **Employee**        | `EMPLOYEE`        | Daily attendance (check-in/out, breaks), task execution, time tracking/timers, weekly timesheet submission, leave applications, personal dashboard.     |
| **Finance**         | `FINANCE`         | Project budgets, expenses, quotations, billing configurations, invoices, and payments (restricted from private HR/medical/disciplinary records).        |

_Note: A user may hold multiple roles (e.g., `PROJECT_MANAGER` + `EMPLOYEE`, or `SUPER_ADMIN` + `HR_ADMIN`) via the `UserRole` mapping._

---

## 3. Functional Requirements

### 3.1 Module 01: Dashboard and Overview

- **FR-01.1 (Role-Adaptive Dashboards):** The system shall render tailored dashboard widgets based on the authenticated user's active roles and permissions.
- **FR-01.2 (Employee Dashboard):** Displays today's attendance status, active running timer, assigned tasks (prioritized/due soon), assigned projects, today's work logs, weekly accumulated working hours, pending submissions (draft/rejected timesheets), and personal leave status/upcoming leaves.
- **FR-01.3 (HR/Admin Dashboard):** Displays total active employees, present today, absent/on-leave today, flagged incomplete attendance records, pending leave applications, pending attendance corrections, pending timesheets (org-wide oversight), and attendance summaries.
- **FR-01.4 (Project Manager Dashboard):** Displays assigned projects with status/progress, team allocation across projects, overdue tasks, blocked tasks, pending timesheet approvals for their projects, and estimated vs. actual hours comparison.
- **FR-01.5 (Super Admin Dashboard):** Displays organization-wide KPIs, user account & MFA status summary, system health indicators (API/DB/storage), core configuration status, and recent security/audit events.

### 3.2 Module 02: Organization and Employee Management

- **FR-02.1 (Unified Directory):** All workforce members (`FULL_TIME`, `INTERN`, `FREELANCER`) shall reside in a single normalized `Employee` table without separate databases per employment type.
- **FR-02.2 (Employee Profile):** Stores unique Employee Code/ID (e.g., `EMP-0001`), full name, work email, phone, department, designation, reporting manager (self-referencing), joining date, employment type, employment status (`ONBOARDING`, `ACTIVE`, `ON_NOTICE`, `INACTIVE`, `TERMINATED`), and user account linkage.
- **FR-02.3 (Departments & Designations):** Admins/HR can create and manage departments (with optional department head) and designations.
- **FR-02.4 (Contracts & Engagement Records):** Tracks employment contracts/agreements (start date, end date, terms summary, contract type, compensation/rate metadata restricted by RBAC, renewal status) and preserves historical contracts.
- **FR-02.5 (Employment Documents):** Secure upload, categorization, and RBAC-protected download of employee documents (ID proofs, offer letters, NDAs, contracts).

### 3.3 Module 03: Client Relationship Management (CRM)

- **FR-03.1 (Lead Management):** Track leads/prospects through lifecycle stages (`NEW`, `CONTACTED`, `QUALIFIED`, `PROPOSAL_SENT`, `NEGOTIATION`, `WON`, `LOST`), lead source, assigned owner, and conversion to Client.
- **FR-03.2 (Client Profiles & Contacts):** Manage client organizations (`PROSPECT`, `ACTIVE`, `ON_HOLD`, `INACTIVE`, `CHURNED`), multiple contacts per client (name, role, email, phone, primary flag), and internal account owner.
- **FR-03.3 (Requirements, Interactions & Meetings):** Record client requirements, interaction history (calls, emails, meetings), meeting notes, and scheduled follow-up reminders.
- **FR-03.4 (Proposals & Agreements):** Track commercial/project proposals and client agreements attached to leads or clients, linked optionally to finance quotations.
- **FR-03.5 (Project Linkage & Isolation):** Associate clients with one or more projects. No client login or portal access is exposed in V1.

### 3.4 Module 04: Project Management

- **FR-04.1 (Project Lifecycle):** Support statuses `DRAFT`, `PLANNED`, `ACTIVE`, `ON_HOLD`, `COMPLETED`, `CANCELLED`, `ARCHIVED`.
- **FR-04.2 (Project Metadata):** Client association, assigned Project Manager, start date, deadline, description, estimated hours, and dynamically aggregated actual logged hours.
- **FR-04.3 (Team Allocation):** Assign employees to projects with project role, allocation percentage/capacity, start/end dates, and active/inactive state.
- **FR-04.4 (Milestones & Deliverables):** Define project milestones (target date, status, completion) and deliverables (linked to milestones, acceptance status).
- **FR-04.5 (Project Documentation):** Upload and organize project specification documents, architecture notes, and reference links scoped by project membership.

### 3.5 Module 05: Task and Work Management

- **FR-05.1 (Task Core):** Tasks belong to a Project and support title, description, priority (`LOW`, `MEDIUM`, `HIGH`, `URGENT`), start date, due date, estimated hours, and statuses (`BACKLOG`, `TODO`, `IN_PROGRESS`, `IN_REVIEW`, `BLOCKED`, `DONE`, `CANCELLED`).
- **FR-05.2 (Assignments):** Assign one or more employees to a task (`TaskAssignment`).
- **FR-05.3 (Subtasks & Dependencies):** Support parent-child subtasks (`parentTaskId`) and task-to-task blocking dependencies (`TaskDependency` with cycle prevention).
- **FR-05.4 (Collaboration & Auditability):** Support task comments, file attachments, and an immutable `TaskStatusHistory` log recording every status transition, actor, and timestamp.
- **FR-05.5 (Views & Filtering):** Provide Kanban board view (grouped by status), tabular List view, My Tasks, Project Tasks, and Overdue Tasks views.

### 3.6 Module 06: Timesheet and Time Tracking

- **FR-06.1 (Server-Authoritative Timer Engine):** Employees can Start, Pause, Resume, and Stop timers against a Project/Task. Every action records server-side UTC timestamps (`NOW()`) in `TimeSession` records; client clocks are display-only.
- **FR-06.2 (Single Active Timer Constraint):** The database and API shall strictly prevent an employee from having more than one active (`endedAt IS NULL`) `TimeSession` simultaneously.
- **FR-06.3 (Multi-Session Work Logs):** A `WorkLog` represents a work item on a specific date, project, optional task, activity type, description, comments, and billable flag (`isBillable`), aggregating one or more `TimeSession` records (or a manual duration entry).
- **FR-06.4 (Work Log States & Policy):**
  - States: `IN_PROGRESS`, `COMPLETED`, `SUBMITTED`, `APPROVED`, `REJECTED`, `LOCKED`.
  - **No rounding** and **no mandatory hour target** enforced; preserve exact recorded seconds.
- **FR-06.5 (Weekly Timesheet Submission):** Employees bundle weekly `WorkLog` entries (Monday–Sunday in `Asia/Kolkata`) into a `TimesheetSubmission` and submit for approval.
- **FR-06.6 (Approval, Rejection & Locking):**
  - Primary approver: Assigned Project Manager (or designated reporting manager).
  - HR/Admin retains organization-wide read visibility.
  - Rejection requires mandatory review comments; rejected logs return to editable state for correction and resubmission.
  - Approved timesheets and their underlying `WorkLog`/`TimeSession` records become `LOCKED` against ordinary edits.
- **FR-06.7 (Post-Approval Correction Workflow):** Any edit to an approved/locked timesheet requires submitting a `CorrectionRequest` with justification, preserving original values and requiring approval before updating.
- **FR-06.8 (No Self-Approval):** Employees/Managers cannot approve their own timesheets; manager submissions auto-route to an alternative authorized reviewer.

### 3.7 Module 07: Office Attendance

- **FR-07.1 (Manual Attendance Actions):** Employees perform manual **Check In**, **Start Break**, **End Break**, and **Check Out**. Multiple breaks per day are permitted.
- **FR-07.2 (Duration Calculations):**
  - `Total Office Duration = Check-out - Check-in` (in seconds)
  - `Total Break Duration = Sum(Completed Break End - Break Start)` (in seconds)
  - `Net Office Duration = Total Office Duration - Total Break Duration`
- **FR-07.3 (Incomplete Record Handling):**
  - The system shall **never** automatically invent or fabricate a missing check-out timestamp.
  - Records missing a check-out (or with an unclosed break) past the business day cutoff in `Asia/Kolkata` are flagged `isIncomplete = true`.
- **FR-07.4 (Attendance Correction Workflow):**
  - Employees (or HR on behalf of employees) may raise an `AttendanceCorrection` request (`CorrectionRequest`) specifying proposed check-in/check-out/break timestamps and a mandatory reason.
  - Original timestamps are permanently preserved alongside corrected timestamps.
  - HR/Admin approves or rejects corrections (subject to no-self-approval).
- **FR-07.5 (Policy Agnosticism):** Shift times, weekly off days, grace periods, late/early rules, and overtime rules are not hardcoded and are stored only as optional/future settings in `CompanySetting`.

### 3.8 Module 08: Leave Management

- **FR-08.1 (Leave Applications):** Employees apply for leave specifying category (`CASUAL`, `SICK`, `PAID`, `UNPAID`, `EMERGENCY`, `OTHER`), start date, end date, duration type (`FULL_DAY`, `HALF_DAY_FIRST`, `HALF_DAY_SECOND`), and reason.
- **FR-08.2 (Leave Workflows):**
  - Primary approver: `HR_ADMIN` (auto-routes to alternative `HR_ADMIN` or `SUPER_ADMIN` if an HR user applies).
  - Rejection requires mandatory review comments.
  - Employees can request cancellation of pending or approved upcoming leaves.
- **FR-08.3 (Leave Calendar & Holidays):** View team/org leave calendar (showing approved leaves without exposing private medical reasons to peers) and company holidays (`Holiday`).
- **FR-08.4 (Deferred Entitlements):** Leave balances, accrual, carry-forward, and encashment are deferred in V1; the system does not block leave submission based on invented quotas.

### 3.9 Module 09: Centralized Approval Management

- **FR-09.1 (Unified Approval Inbox):** Centralizes pending approvals across:
  1. `WEEKLY_TIMESHEET` -> Assigned Project Manager / Reporting Manager
  2. `LEAVE_REQUEST` -> HR/Admin
  3. `ATTENDANCE_CORRECTION` (and `TIMESHEET_CORRECTION`) -> HR/Admin (or PM/HR for timesheet corrections)
- **FR-09.2 (Self-Approval Prohibition):** Enforced in business logic and database constraints—`requesterId !== approverId`.
- **FR-09.3 (Fallback Routing):** If the primary designated approver is the requester or inactive/unassigned, the engine routes to an eligible alternate authorized reviewer.
- **FR-09.4 (Immutable Approval History):** Every submission, routing, approval, rejection, and escalation creates an immutable `Approval` record with actor, decision, comment, and timestamp.

### 3.10 Module 10: Reports and Analytics

- **FR-10.1 (Operational Reports):**
  - Employee work summaries (hours by project/task/activity, billable vs. non-billable).
  - Project-wise and Client-wise hours.
  - Task completion & status distribution reports.
  - Attendance summaries (present, absent, incomplete, net hours, break durations).
  - Leave reports by category, employee, and period.
  - Team workload distribution & Estimated vs. Actual project hours.
- **FR-10.2 (Granularity & Export):** Weekly, monthly, and custom date range filters (evaluated in `Asia/Kolkata`); CSV export support.
- **FR-10.3 (Ethical Reporting Constraint):** Reports present factual time and work allocation data without automated "employee productivity scoring."

### 3.11 Module 11: Finance Foundation

- **FR-11.1 (Configurable Structures):** Support `ProjectBudget` (fixed-price or hourly budget caps), `Expense` (project/internal expense tracking with receipt attachment and status), `BillingConfiguration` (configurable currency, billing model enum `UNDECIDED | FIXED_PRICE | HOURLY | RETAINER | MILESTONE`, rate cards), `Quotation`, `Invoice`, and `Payment` records.
- **FR-11.2 (Deferred Accounting):** Full tax computation, automated invoicing rules, and general ledger accounting are deferred until business billing policies are finalized.

### 3.12 Module 12: Notifications & Audit

- **FR-12.1 (In-App Notifications):** Trigger notifications for task assignments, upcoming deadlines, weekly timesheet submission reminders, approval/rejection decisions, leave decisions, and attendance incomplete flags.
- **FR-12.2 (Pluggable Delivery):** Notification service abstracts delivery channels (`IN_APP` active in V1; `EMAIL` via configurable SMTP/provider interface).
- **FR-12.3 (Comprehensive Audit Log):** Immutable `AuditLog` capturing security events (logins, MFA changes, role changes, password resets) and sensitive business mutations (approvals, corrections, compensation/contract edits).

---

## 4. Non-Functional Requirements

| Category                       | Requirement                                                                                                                                                                                                                         |
| :----------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Security**                   | Argon2id password hashing; TOTP MFA (mandatory for `SUPER_ADMIN`, optional for other roles); HttpOnly/Secure/SameSite server-side sessions; RBAC + resource-level checks on every endpoint; login rate limiting; TLS in production. |
| **Data Integrity**             | UUIDv4/v7 primary keys; PostgreSQL foreign keys & check constraints; ACID transactions for timer stops, approvals, and corrections; immutable historical logs.                                                                      |
| **Timezone Accuracy**          | All DB timestamps stored in `TIMESTAMPTZ` (UTC); business dates/weeks and UI rendering localized to `Asia/Kolkata`.                                                                                                                 |
| **Performance**                | P95 API response < 250 ms for standard transactional reads/writes under 50 concurrent users; paginated list endpoints (max page size 100).                                                                                          |
| **Usability & Responsiveness** | Mobile-first responsive layouts for employee daily actions (attendance check-in, timer start/stop, leave apply) and full workspace views on desktop.                                                                                |
| **Maintainability**            | Strict TypeScript across frontend/backend/shared; OpenAPI/Swagger auto-generated from DTOs; automated unit & integration tests in CI.                                                                                               |
| **Availability & Recovery**    | Containerized deployment via Docker; daily automated PostgreSQL backups (`pg_dump`) with documented restore procedure.                                                                                                              |

---

## 5. Assumptions & Deferred Policies

### 5.1 Explicit Assumptions

1. **Workweek Definition:** Weekly timesheets follow Monday–Sunday in `Asia/Kolkata` (configurable via `CompanySetting` if needed later).
2. **Incomplete Attendance Cutoff:** An open `AttendanceSession` from a previous `Asia/Kolkata` calendar date is flagged `isIncomplete` when a scheduled daily job runs after midnight IST or when the employee attempts a new day's Check-In.
3. **File Storage:** Local disk volume in local Docker development; S3-compatible object storage (e.g., AWS S3 / Cloudflare R2 / MinIO) via a unified `StorageProvider` interface in cloud deployment.

### 5.2 Deferred Business Policies (Not Hardcoded)

- Office shift start/end times, weekly off days, grace period, late arrival, early departure, and overtime calculation rules.
- Leave balance quotas, accrual frequency, carry-forward caps, and encashment formulas.
- Client billing rates, invoice numbering formats, GST/tax rules, and payment terms.
- Required daily/weekly working hour targets and time rounding increments.
