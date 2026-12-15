# API Specification

## Integrated Company Management System (ICMS)

**Base Path:** `/api/v1`  
**OpenAPI / Swagger UI:** `/api/docs` (disabled or auth-gated in production)  
**Authentication:** HttpOnly `icms_sid` server-side session cookie  
**Content-Type:** `application/json` (except file uploads: `multipart/form-data`)

---

## 1. Standard Conventions

### 1.1 Response Envelopes

**Success (Single Resource / Action):**

```json
{
  "data": { ... },
  "meta": { "timestamp": "2026-12-14T07:00:00.000Z" }
}
```

**Success (Paginated List):**

```json
{
  "data": [ ... ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 45,
    "totalPages": 3
  }
}
```

**Error Response (RFC 7807-inspired):**

```json
{
  "error": {
    "code": "SELF_APPROVAL_FORBIDDEN",
    "message": "Users cannot approve their own requests.",
    "details": [],
    "requestId": "req_01J..."
  }
}
```

### 1.2 Common HTTP Status Codes

- `200 OK` / `201 Created`: Success
- `400 Bad Request`: DTO validation failure / invalid state transition
- `401 Unauthorized`: Missing, expired, or revoked session
- `403 Forbidden`: Missing permission, resource policy denied, or MFA setup/verification incomplete
- `404 Not Found`: Resource does not exist (or hidden for privacy policy)
- `409 Conflict`: Unique constraint / concurrent running timer / duplicate attendance punch
- `429 Too Many Requests`: Rate limit exceeded

---

## 2. Module Endpoint Specifications

### 2.1 Auth & MFA (`/auth`)

| Method   | Endpoint                | Auth / Permission                                 | Request Payload                    | Response / Notes                                                                                                 |
| :------- | :---------------------- | :------------------------------------------------ | :--------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/auth/login`           | Public (Throttled)                                | `{ email, password }`              | Sets `icms_sid` cookie. Returns `{ user, authState: 'AUTHENTICATED' \| 'PARTIAL_MFA' \| 'MFA_SETUP_REQUIRED' }`. |
| `POST`   | `/auth/logout`          | Session                                           | —                                  | Revokes current session, clears cookie.                                                                          |
| `GET`    | `/auth/me`              | Session (Any state)                               | —                                  | Returns user profile, employee summary, roles, permissions, `authState`.                                         |
| `POST`   | `/auth/password/change` | Authenticated                                     | `{ currentPassword, newPassword }` | Revokes other sessions.                                                                                          |
| `POST`   | `/auth/password/forgot` | Public (Throttled)                                | `{ email }`                        | Always returns `200` (prevents email enumeration); sends short-lived reset token if account active.              |
| `POST`   | `/auth/password/reset`  | Public (Throttled)                                | `{ token, newPassword }`           | Consumes single-use token, revokes all active sessions.                                                          |
| `POST`   | `/auth/mfa/setup`       | Session (`AUTHENTICATED` or `MFA_SETUP_REQUIRED`) | —                                  | Generates TOTP secret + QR `otpauth://` URI.                                                                     |
| `POST`   | `/auth/mfa/enable`      | Session                                           | `{ code }`                         | Verifies TOTP, enables MFA, returns **one-time plaintext recovery codes** (stored hashed).                       |
| `POST`   | `/auth/mfa/verify`      | Session (`PARTIAL_MFA`)                           | `{ code \| recoveryCode }`         | Upgrades session to `AUTHENTICATED`.                                                                             |
| `POST`   | `/auth/mfa/disable`     | Authenticated                                     | `{ currentPassword, code }`        | Disables optional MFA; denied if MFA is mandatory under active company/env MFA policy.                           |
| `GET`    | `/auth/sessions`        | Authenticated                                     | —                                  | Lists current user's active sessions.                                                                            |
| `DELETE` | `/auth/sessions/:id`    | Authenticated                                     | —                                  | Revokes specific session owned by caller.                                                                        |

### 2.2 Users & RBAC Administration (`/admin/users`, `/admin/roles`, `/admin/settings/mfa-policy`)

| Method   | Endpoint                     | Permission        | Description                                                                                                      |
| :------- | :--------------------------- | :---------------- | :--------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/admin/settings/mfa-policy` | `settings:manage` | Get effective company-level MFA policy (`OPTIONAL`, `ROLE_BASED`, `ALL_USERS`) and environment default.          |
| `PUT`    | `/admin/settings/mfa-policy` | `settings:manage` | Update company-level MFA enforcement policy (`security.mfa_policy` in `company_settings`).                       |
| `GET`    | `/admin/users`               | `users:read`      | List users with roles, status, MFA enrollment flag.                                                              |
| `POST`   | `/admin/users`               | `users:create`    | Provision local user (`{ email, temporaryPassword, roleIds, employeeId? }`). Public registration does not exist. |
| `PATCH`  | `/admin/users/:id/status`    | `users:manage`    | Enable/lock/disable account; revokes all sessions on disable.                                                    |
| `PUT`    | `/admin/users/:id/roles`     | `roles:assign`    | Update user roles; revokes sessions cleanly.                                                                     |
| `DELETE` | `/admin/users/:id/sessions`  | `users:manage`    | Force-revoke all sessions for a user.                                                                            |
| `POST`   | `/admin/users/:id/mfa/reset` | `users:manage`    | Clear MFA configuration and revoke sessions to force clean re-enrollment on next login if policy requires MFA.   |
| `GET`    | `/admin/roles`               | `roles:read`      | List roles and mapped permissions.                                                                               |
| `GET`    | `/admin/audit-logs`          | `audit:read`      | Paginated queryable audit log (`actorId`, `action`, `entityType`, `from`, `to`).                                 |

### 2.3 Organization & Employees (`/employees`, `/departments`, `/designations`)

| Method                   | Endpoint                                   | Permission                          | Description                                                                                                                                              |
| :----------------------- | :----------------------------------------- | :---------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`                    | `/employees`                               | `employees:read_directory`          | Directory search/filter (`departmentId`, `employmentType`, `status`). Returns public directory fields for standard employees; full profile for HR/Admin. |
| `POST`                   | `/employees`                               | `employees:create`                  | Create employee (`employeeCode`, `fullName`, `workEmail`, `employmentType`, `joiningDate`, etc.).                                                        |
| `GET`                    | `/employees/:id`                           | `employees:read_directory` + Policy | Own profile or HR/Admin sees full profile; peers see non-private directory info only.                                                                    |
| `PATCH`                  | `/employees/:id`                           | `employees:update`                  | Update employee profile; `Employee` can edit limited personal phone only if enabled, HR edits employment fields.                                         |
| `GET`                    | `/employees/:id/contracts`                 | `contracts:read` + Policy           | Strictly HR/Admin (or own contracts). Compensation hidden unless `contracts:read_compensation`.                                                          |
| `POST`                   | `/employees/:id/contracts`                 | `contracts:manage`                  | Create/renew employment contract; supersedes prior active contract if requested.                                                                         |
| `GET`                    | `/employees/:id/documents`                 | `employee_docs:read` + Policy       | HR/Admin or owner only.                                                                                                                                  |
| `POST`                   | `/employees/:id/documents`                 | `employee_docs:manage`              | Multipart upload (`PDF/PNG/JPG`, max 10MB).                                                                                                              |
| `GET`                    | `/employees/:id/documents/:docId/download` | `employee_docs:read` + Policy       | Streams file with `Content-Disposition: attachment` & `X-Content-Type-Options: nosniff`.                                                                 |
| `GET` / `POST` / `PATCH` | `/departments`, `/designations`            | `org:read` / `org:manage`           | Manage departments & designations.                                                                                                                       |

### 2.4 CRM (`/crm/leads`, `/crm/clients`)

| Method           | Endpoint                                  | Permission                | Description                                                                            |
| :--------------- | :---------------------------------------- | :------------------------ | :------------------------------------------------------------------------------------- |
| `GET` / `POST`   | `/crm/leads`                              | `crm:read` / `crm:manage` | List/filter leads by stage/owner; create lead.                                         |
| `GET` / `PATCH`  | `/crm/leads/:id`                          | `crm:read` / `crm:manage` | View/update lead stage, requirements, value.                                           |
| `POST`           | `/crm/leads/:id/convert`                  | `crm:manage`              | Transactional conversion: sets lead `WON`, creates `Client` + initial `ClientContact`. |
| `GET` / `POST`   | `/crm/clients`                            | `crm:read` / `crm:manage` | List/create client profiles.                                                           |
| `GET` / `PATCH`  | `/crm/clients/:id`                        | `crm:read` / `crm:manage` | Client detail with contacts, projects, interactions.                                   |
| `POST` / `PATCH` | `/crm/clients/:id/contacts`               | `crm:manage`              | Add/update client contacts.                                                            |
| `GET` / `POST`   | `/crm/interactions`                       | `crm:read` / `crm:manage` | Log meetings, calls, emails, follow-up reminders (`followUpAt`).                       |
| `PATCH`          | `/crm/interactions/:id/complete-followup` | `crm:manage`              | Mark follow-up reminder done.                                                          |

### 2.5 Projects (`/projects`)

| Method                    | Endpoint                     | Permission                                   | Description                                                                                                                            |
| :------------------------ | :--------------------------- | :------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`                     | `/projects`                  | `projects:read` + Policy                     | `SUPER_ADMIN`/`HR_ADMIN`/`FINANCE` (non-HR)/authorized PMs see scoped projects; `EMPLOYEE` sees assigned projects only (`scope=mine`). |
| `POST`                    | `/projects`                  | `projects:create`                            | Create project (`name`, `projectCode`, `clientId?`, `projectManagerId`, `status`, dates, `estimatedHours`).                            |
| `GET` / `PATCH`           | `/projects/:id`              | `projects:read` / `projects:update` + Policy | Detail includes aggregated `actualHours` from `work_logs`. Update restricted to Admin or assigned PM.                                  |
| `GET` / `POST` / `DELETE` | `/projects/:id/members`      | `projects:manage_members` + Policy           | Allocate/remove team members with allocation % & role (soft-deactivates with `removedAt` date).                                        |
| `GET` / `POST` / `PATCH`  | `/projects/:id/milestones`   | `projects:read` / `projects:update` + Policy | Manage project milestones.                                                                                                             |
| `GET` / `POST` / `PATCH`  | `/projects/:id/deliverables` | `projects:read` / `projects:update` + Policy | Manage deliverables linked to milestones.                                                                                              |
| `GET` / `POST`            | `/projects/:id/documents`    | `projects:read` / `projects:update` + Policy | Upload/link project documentation.                                                                                                     |

### 2.6 Tasks (`/tasks`)

| Method            | Endpoint                  | Permission                             | Description                                                                                                                                                                               |
| :---------------- | :------------------------ | :------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`             | `/tasks`                  | `tasks:read` + Policy                  | Filter by `projectId`, `assigneeId=me`, `status`, `priority`, `overdue=true`, `view=kanban\|list`.                                                                                        |
| `POST`            | `/tasks`                  | `tasks:create` + Policy                | Create task or subtask (`parentTaskId`) inside accessible project.                                                                                                                        |
| `GET` / `PATCH`   | `/tasks/:id`              | `tasks:read` / `tasks:update` + Policy | View/update details.                                                                                                                                                                      |
| `PATCH`           | `/tasks/:id/status`       | `tasks:update_status` + Policy         | Updates status + board position and appends `TaskStatusHistory` inside transaction. Blocks transition if unmet `TaskDependency` exists (unless explicitly overridden by PM with comment). |
| `PUT`             | `/tasks/:id/assignees`    | `tasks:assign` + Policy                | Sync task assignees (notifies newly assigned employees).                                                                                                                                  |
| `POST` / `DELETE` | `/tasks/:id/dependencies` | `tasks:update` + Policy                | Add/remove blocking dependency (validates DAG—rejects circular dependencies with `400`).                                                                                                  |
| `GET` / `POST`    | `/tasks/:id/comments`     | `tasks:comment` + Policy               | List/post comments.                                                                                                                                                                       |
| `POST` / `GET`    | `/tasks/:id/attachments`  | `tasks:update` / `tasks:read` + Policy | Upload/download task attachments.                                                                                                                                                         |

### 2.7 Timesheets & Server-Authoritative Timer (`/timesheets`, `/timers`)

| Method             | Endpoint                                | Permission                                                     | Description                                                                                                                                                                                                           |
| :----------------- | :-------------------------------------- | :------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`              | `/timers/active`                        | `worklogs:own`                                                 | Returns currently running `TimeSession` + parent `WorkLog` (or `null`), with server `serverNow` for drift-free display.                                                                                               |
| `POST`             | `/timers/start`                         | `worklogs:own`                                                 | `{ projectId, taskId?, activityType, description, isBillable? }`. Creates `WorkLog` (or resumes) + `TimeSession` (`startedAt = NOW()`). Fails `409` if timer already running.                                         |
| `POST`             | `/timers/pause`                         | `worklogs:own`                                                 | Closes active `TimeSession` (`endedAt = NOW()`, computes exact `durationSeconds`), increments `WorkLog.totalSeconds`, keeps `WorkLog.status = IN_PROGRESS`.                                                           |
| `POST`             | `/timers/resume`                        | `worklogs:own`                                                 | `{ workLogId }`. Validates `WorkLog` is editable (`IN_PROGRESS`/`COMPLETED`/`REJECTED`) and starts a new `TimeSession`.                                                                                               |
| `POST`             | `/timers/stop`                          | `worklogs:own`                                                 | Closes active `TimeSession` (if running) and marks `WorkLog.status = COMPLETED`.                                                                                                                                      |
| `GET` / `POST`     | `/work-logs`                            | `worklogs:own` (or `worklogs:read_team` / `read_all` + Policy) | List work logs; create manual entry (`{ projectId, taskId?, workDate, durationSeconds, activityType, description, comments?, isBillable }`).                                                                          |
| `PATCH` / `DELETE` | `/work-logs/:id`                        | `worklogs:own` + Policy                                        | Allowed ONLY if owner and status in `['IN_PROGRESS', 'COMPLETED', 'REJECTED']`. Rejected with `403/400` if `SUBMITTED`, `APPROVED`, or `LOCKED`.                                                                      |
| `GET`              | `/timesheets/weekly`                    | `worklogs:own` + Policy                                        | Fetch weekly view (`weekStartDate=YYYY-MM-DD`, defaults to current IST week) for self or permitted subordinate.                                                                                                       |
| `POST`             | `/timesheets/submit`                    | `timesheets:submit`                                            | `{ weekStartDate }`. Stops/rejects if active timer exists for that week; bundles all `COMPLETED`/`REJECTED` logs in week into `TimesheetSubmission`, sets `SUBMITTED`, creates `Approval` routed via Approval Engine. |
| `POST`             | `/timesheets/:submissionId/corrections` | `timesheets:own`                                               | Submits `CorrectionRequest` for an `APPROVED`/`LOCKED` submission with `proposedPayload` & mandatory `reason`.                                                                                                        |

### 2.8 Office Attendance (`/attendance`)

| Method | Endpoint                              | Permission                               | Description                                                                                                                                                                        |
| :----- | :------------------------------------ | :--------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/attendance/today`                   | `attendance:own`                         | Today's `AttendanceRecord`, active `AttendanceSession`, `BreakSession` list, server time, and calculated live durations.                                                           |
| `POST` | `/attendance/check-in`                | `attendance:own`                         | Manual check-in (`NOW()`). Rejects `409` if already checked in today without check-out, or flags/blocks if prior unclosed session needs resolution (configurable/documented rule). |
| `POST` | `/attendance/break/start`             | `attendance:own`                         | Starts `BreakSession` on open `AttendanceSession`. Rejects if not checked in or already on break.                                                                                  |
| `POST` | `/attendance/break/end`               | `attendance:own`                         | Ends active `BreakSession`, computes `durationSeconds`, updates `totalBreakSeconds`.                                                                                               |
| `POST` | `/attendance/check-out`               | `attendance:own`                         | Auto-rejects or requires closing open break first (prevents ambiguous state), records `checkOutAt = NOW()`, computes `totalOfficeSeconds` & `netOfficeSeconds`.                    |
| `GET`  | `/attendance/records`                 | `attendance:own` / `attendance:read_all` | Employee sees own records only; HR/Admin sees org records filtered by date/employee/`isIncomplete=true`.                                                                           |
| `POST` | `/attendance/records/:id/corrections` | `attendance:own` / `attendance:correct`  | Submit `CorrectionRequest` (`proposedCheckInAt`, `proposedCheckOutAt`, `proposedBreaks`, mandatory `reason`). Preserves originals.                                                 |

### 2.9 Leave & Holidays (`/leave`, `/holidays`)

| Method                    | Endpoint                     | Permission                                  | Description                                                                                                                                                                                         |
| :------------------------ | :--------------------------- | :------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`                     | `/leave/types`               | Authenticated                               | List active leave categories (`CASUAL`, `SICK`, `PAID`, `UNPAID`, `EMERGENCY`, `OTHER`).                                                                                                            |
| `GET` / `POST`            | `/leave/requests`            | `leave:own` / `leave:read_all`              | Employee sees own leaves; HR sees all. Create leave request (`leaveTypeId`, `startDate`, `endDate`, `durationType`, `reason`). Creates `Approval` routed to HR/Admin (with self-approval fallback). |
| `POST`                    | `/leave/requests/:id/cancel` | `leave:own`                                 | Owner cancels `PENDING` directly, or requests cancellation (`CANCELLATION_REQUESTED`) for future `APPROVED` leave.                                                                                  |
| `GET`                     | `/leave/calendar`            | `leave:read_calendar`                       | Returns approved leaves in date range. **Privacy filter:** Non-HR users see `{ employeeName, dates, durationType }` without private `reason` or `leaveType` details if sensitive.                   |
| `GET` / `POST` / `DELETE` | `/holidays`                  | Authenticated (read) / `hr:manage_holidays` | Company holiday calendar.                                                                                                                                                                           |

### 2.10 Centralized Approvals (`/approvals`)

| Method | Endpoint                 | Permission                | Description                                                                                                                                                                                                                                                                                                                                         |
| :----- | :----------------------- | :------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/approvals/inbox`       | `approvals:act`           | Returns pending `Approval` items assigned to `currentUser.employeeId` (filtered by `entityType`).                                                                                                                                                                                                                                                   |
| `GET`  | `/approvals/history`     | `approvals:read` + Policy | Approval trail for an entity or actor.                                                                                                                                                                                                                                                                                                              |
| `POST` | `/approvals/:id/approve` | `approvals:act` + Policy  | `{ comment? }`. Transactional: verifies `assignedApproverId === currentEmployeeId` (or Super Admin override where permitted, NEVER `requesterEmployeeId === currentEmployeeId`), updates target entity status (`LOCKED` for timesheet, `APPROVED` for leave, applies corrected timestamps for attendance/timesheet correction), notifies requester. |
| `POST` | `/approvals/:id/reject`  | `approvals:act` + Policy  | `{ comment }` (**mandatory non-empty comment**). Returns timesheet/work logs to `REJECTED` editable state; marks leave/correction `REJECTED`; notifies requester.                                                                                                                                                                                   |

### 2.11 Dashboards, Reports & Finance (`/dashboards`, `/reports`, `/finance`, `/notifications`)

| Method                   | Endpoint                                                                                                                             | Permission                                    | Description                                                                                                                                 |
| :----------------------- | :----------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`                    | `/dashboards/summary`                                                                                                                | Authenticated                                 | Returns composite widgets tailored to caller's active permissions/roles.                                                                    |
| `GET`                    | `/reports/work-summary`                                                                                                              | `reports:read_work` + Policy                  | Employee/Project/Client hours (weekly/monthly/custom IST range). Scoped by role (Employee: own, PM: assigned projects, HR/SuperAdmin: all). |
| `GET`                    | `/reports/attendance`                                                                                                                | `reports:read_attendance`                     | HR/Admin & Super Admin (or own summary).                                                                                                    |
| `GET`                    | `/reports/leave`                                                                                                                     | `reports:read_leave`                          | HR/Admin & Super Admin.                                                                                                                     |
| `GET`                    | `/reports/projects-vs-actual`                                                                                                        | `reports:read_projects` + Policy              | Estimated vs. actual hours, task completion, workload distribution.                                                                         |
| `GET`                    | `/reports/export/:type`                                                                                                              | `reports:export` + Policy                     | Streams UTF-8 CSV export respecting the same resource-level scopes.                                                                         |
| `GET` / `POST` / `PATCH` | `/finance/billing-configs`, `/finance/budgets`, `/finance/expenses`, `/finance/quotations`, `/finance/invoices`, `/finance/payments` | `finance:read` / `finance:manage`             | Finance foundation CRUD endpoints (isolated from private HR employee records).                                                              |
| `GET` / `PATCH`          | `/notifications`, `/notifications/:id/read`, `/notifications/read-all`                                                               | Authenticated                                 | User's own notification inbox.                                                                                                              |
| `GET` / `PUT`            | `/settings`                                                                                                                          | `settings:manage`                             | Read/update `CompanySetting` records.                                                                                                       |
| `GET`                    | `/health`                                                                                                                            | Public (minimal) / Detailed for `SUPER_ADMIN` | Liveness/readiness check (`db: up`).                                                                                                        |
