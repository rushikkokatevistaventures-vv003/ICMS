# Role-Based Access Control (RBAC) & Authorization Policy

## Integrated Company Management System (ICMS)

**Document Version:** 1.0  
**Model:** Hybrid RBAC (Role -> Permission Keys) + Service-Layer Resource Policies (ABAC)

---

## 1. Roles Definition

| Role Code         | Scope Summary                                                                                                                                    | Mandatory MFA                |
| :---------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------- |
| `SUPER_ADMIN`     | Full platform administration, system configuration, user/role provisioning, audit logs, fallback approval authority.                             | **YES**                      |
| `HR_ADMIN`        | Employee lifecycle, contracts/documents, attendance oversight & corrections, leave approvals, holiday management, org-wide timesheet visibility. | Optional                     |
| `PROJECT_MANAGER` | Assigned project management, team allocation, task management, weekly timesheet approvals for assigned projects, project reports.                | Recommended (Optional in V1) |
| `EMPLOYEE`        | Self-service attendance, timer/work logs, weekly timesheets, leave applications, assigned tasks & projects, directory lookup.                    | Recommended (Optional in V1) |
| `FINANCE`         | Project budgets, expenses, billing configurations, quotations, invoices, payments, billable hours reporting. Restricted from HR private records. | Recommended (Optional in V1) |

---

## 2. Permission Matrix

Legend: **ALL** = Organization-wide | **ASSIGNED** = Assigned projects / managed team only | **OWN** = Self only | **DIR** = Public directory fields only (Name, Email, Dept, Designation, Manager) | **—** = Denied

| Module / Capability                              | Permission Key                                          | `SUPER_ADMIN` | `HR_ADMIN` |    `PROJECT_MANAGER`    |       `EMPLOYEE`        |        `FINANCE`         |
| :----------------------------------------------- | :------------------------------------------------------ | :-----------: | :--------: | :---------------------: | :---------------------: | :----------------------: |
| **Users & Security**                             |                                                         |               |            |                         |                         |                          |
| View/Provision/Disable Users                     | `users:read`, `users:create`, `users:manage`            |      ALL      |     —      |            —            |            —            |            —             |
| Assign Roles & Permissions                       | `roles:read`, `roles:assign`                            |      ALL      |     —      |            —            |            —            |            —             |
| View Audit Logs                                  | `audit:read`                                            |      ALL      |     —      |            —            |            —            |            —             |
| Manage Company Settings                          | `settings:manage`                                       |      ALL      |     —      |            —            |            —            |            —             |
| **Organization & HR**                            |                                                         |               |            |                         |                         |                          |
| View Employee Directory                          | `employees:read_directory`                              |      ALL      |    ALL     |           DIR           |           DIR           |           DIR            |
| View Full Employee Profile (Private)             | `employees:read_private`                                |      ALL      |    ALL     |            —            |           OWN           |            —             |
| Create/Update Employees                          | `employees:create`, `employees:update`                  |      ALL      |    ALL     |            —            |            —            |            —             |
| Manage Departments & Designations                | `org:read`, `org:manage`                                |      ALL      |    ALL     |          READ           |          READ           |           READ           |
| View/Manage Contracts & HR Docs                  | `contracts:read`, `contracts:manage`, `employee_docs:*` |      ALL      |    ALL     |            —            |       OWN (Read)        |            —             |
| View Contract Compensation                       | `contracts:read_compensation`                           |      ALL      |    ALL     |            —            |           OWN           |            —*            |
| **CRM**                                          |                                                         |               |            |                         |                         |                          |
| View Leads, Clients, Interactions                | `crm:read`                                              |      ALL      | ALL (Read) |           ALL           |            —            |    ALL (Clients only)    |
| Create/Update Leads, Clients, Interactions       | `crm:manage`                                            |      ALL      |     —      |           ALL           |            —            |            —             |
| **Projects**                                     |                                                         |               |            |                         |                         |                          |
| View Projects                                    | `projects:read`                                         |      ALL      |    ALL     |        ASSIGNED         |        ASSIGNED         | ALL (Commercial summary) |
| Create Projects                                  | `projects:create`                                       |      ALL      |     —      |           YES           |            —            |            —             |
| Update Project / Milestones / Deliverables       | `projects:update`, `projects:manage_members`            |      ALL      |     —      |      ASSIGNED (PM)      |            —            |            —             |
| **Tasks**                                        |                                                         |               |            |                         |                         |                          |
| View/Comment Tasks                               | `tasks:read`, `tasks:comment`                           |      ALL      |     —      |        ASSIGNED         |        ASSIGNED         |            —             |
| Create/Assign/Edit Tasks                         | `tasks:create`, `tasks:assign`, `tasks:update`          |      ALL      |     —      |      ASSIGNED (PM)      | ASSIGNED (Own/Created)* |            —             |
| Update Task Status                               | `tasks:update_status`                                   |      ALL      |     —      |        ASSIGNED         |     ASSIGNED (Own)      |            —             |
| **Timesheets & Timers**                          |                                                         |               |            |                         |                         |                          |
| Timer & Own Work Logs                            | `worklogs:own`, `timesheets:submit`                     |      OWN      |    OWN     |           OWN           |           OWN           |           OWN            |
| View Team/Org Work Logs & Timesheets             | `worklogs:read_team`, `worklogs:read_all`               |      ALL      |    ALL     |        ASSIGNED         |            —            |     BILLABLE SUMMARY     |
| Approve/Reject Weekly Timesheets                 | `timesheets:approve`                                    |   FALLBACK    |  FALLBACK  |      ASSIGNED (PM)      |            —            |            —             |
| **Office Attendance**                            |                                                         |               |            |                         |                         |                          |
| Check-in/Out, Breaks, Own Records                | `attendance:own`                                        |      OWN      |    OWN     |           OWN           |           OWN           |           OWN            |
| View Org Attendance & Incomplete Flags           | `attendance:read_all`                                   |      ALL      |    ALL     |            —            |            —            |            —             |
| Approve/Apply Attendance Corrections             | `attendance:correct`, `attendance:approve`              |   FALLBACK    |    ALL     |            —            |            —            |            —             |
| **Leave Management**                             |                                                         |               |            |                         |                         |                          |
| Apply/Cancel Own Leave                           | `leave:own`                                             |      OWN      |    OWN     |           OWN           |           OWN           |           OWN            |
| View Leave Calendar (Sanitized)                  | `leave:read_calendar`                                   |      ALL      |    ALL     |     ALL (Sanitized)     |     ALL (Sanitized)     |     ALL (Sanitized)      |
| View Full Leave Details & Approve/Reject         | `leave:read_all`, `leave:approve`                       |   FALLBACK    |    ALL     |            —            |            —            |            —             |
| Manage Holidays                                  | `hr:manage_holidays`                                    |      ALL      |    ALL     |            —            |            —            |            —             |
| **Finance Foundation**                           |                                                         |               |            |                         |                         |                          |
| View/Manage Budgets, Billing, Invoices, Payments | `finance:read`, `finance:manage`                        |      ALL      |     —      | ASSIGNED (Budgets Read) |            —            |           ALL            |
| Record/Approve Expenses                          | `expenses:own`, `finance:manage`                        |      ALL      |     —      |            —            |      OWN (Record)       |           ALL            |
| **Reports & Analytics**                          |                                                         |               |            |                         |                         |                          |
| Work, Project, Client, Attendance, Leave Reports | `reports:read_*`, `reports:export`                      |      ALL      |    ALL     |        ASSIGNED         |           OWN           |     BILLABLE/FINANCE     |

_\*Note:_ `FINANCE` is explicitly blocked from `employees:read_private`, `employee_docs:read`, `attendance:read_all`, and `leave:read_all` so Finance does not gain unrestricted access to private HR records.

---

## 3. Resource-Level Authorization Policies

Permission keys alone are never sufficient. Every service method enforces contextual resource checks:

1. **Employee Privacy Policy (`EmployeeAccessPolicy`):**
   - Any authenticated user can query `GET /employees` for directory lookup, which projects **only** `{ id, employeeCode, fullName, workEmail, department, designation, reportingManager, employmentType, employmentStatus }`.
   - `personalEmail`, `phone` (unless shared), `contracts`, `compensationAmount`, `employeeDocuments`, `attendanceRecords`, and `leaveRequests` are strictly blocked (`403 Forbidden`) unless `caller.employeeId === targetEmployeeId` OR caller holds `HR_ADMIN` / `SUPER_ADMIN`.
2. **Project Scoping Policy (`ProjectAccessPolicy`):**
   - `EMPLOYEE`: Can read a project, its milestones/deliverables/docs, and its tasks **only** if an active `ProjectMember` record exists for `(projectId, caller.employeeId)`.
   - `PROJECT_MANAGER`: Can manage projects where `project.projectManagerId === caller.employeeId` (or where assigned as Lead/PM member). Cannot view or mutate other PMs' unassigned projects unless also granted `projects:read_all`.
3. **Timesheet Edit Lock Policy (`WorkLogLockPolicy`):**
   - Even the owner of a `WorkLog` receives `403/400` on `PATCH/DELETE` if `workLog.status` is `SUBMITTED`, `APPROVED`, or `LOCKED`. Post-approval modifications are allowed **only** via an approved `CorrectionRequest`.
4. **Centralized Approval & Self-Approval Prevention Policy (`ApprovalPolicy`):**
   - **Hard Invariant:** `requesterEmployeeId !== caller.employeeId` on both `approve` and `reject` endpoints AND enforced via database `CHECK` constraints on `approvals`.
   - **Routing Rules:**
     - `WEEKLY_TIMESHEET`:
       1. Primary: If all logs belong to one project, assign to `project.projectManagerId`. If logs span multiple projects or internal work, assign to `employee.reportingManagerId` (with per-project PM visibility). _(If PM and Reporting Manager differ on multi-project weeks, see `DECISIONS.md` Open Decision #1)._
       2. Self-Submission Fallback: If the computed primary approver equals `requesterEmployeeId` (e.g., a PM submitting their own timesheet, or an employee with no reporting manager), route to the employee's reporting manager (if different), else an active `HR_ADMIN`, else an active `SUPER_ADMIN` who is not the requester.
     - `LEAVE_REQUEST` & `ATTENDANCE_CORRECTION`:
       1. Primary: First eligible active `HR_ADMIN` who is not `requesterEmployeeId`.
       2. Self-Submission Fallback: If the requester IS the sole `HR_ADMIN`, route to an active `SUPER_ADMIN` who is not `requesterEmployeeId`.
   - **Edge Case (Small 4-User Company):** Since the initial company has 1 HR/Admin and 3 working members (one of whom may be Super Admin or PM), fallback routing guarantees every user—including the HR/Admin and PM—always has a non-self authorized reviewer!

---

## 4. Navigation Visibility Rules

Frontend sidebar groups render conditionally based on `user.permissions`:

- **Dashboard:** Always visible (adapts widgets to permissions).
- **Organization -> Employees / Departments:** Visible to all (`employees:read_directory`), but **Roles and Permissions** only visible with `roles:read`.
- **CRM:** Visible only with `crm:read`.
- **Projects:** Visible to all with `projects:read`; `All Projects` vs `My Projects` label/tab adapts to scope.
- **Tasks:** Visible with `tasks:read` (`My Tasks`, `All Tasks`, `Kanban Board`).
- **Time and Attendance:** `My Timesheet`, `Attendance`, `Leave` visible to all employees (`worklogs:own`, `attendance:own`, `leave:own`); `Team Timesheets` visible with `worklogs:read_team` or `worklogs:read_all`; `Approvals` badge visible with `approvals:act`.
- **Finance:** Visible only with `finance:read`.
- **Reports and Analytics:** Visible with any `reports:read_*` permission.
- **Settings:** Visible with `settings:manage` (plus personal Security/MFA settings inside user profile menu for everyone).
