# UI/UX Specification & Wireframes

## Integrated Company Management System (ICMS)

**Document Version:** 1.0  
**Design Direction:** Clean, minimal, high-density enterprise SaaS (Linear/Rippling-inspired clarity—no decorative bloat)  
**Display Timezone:** `Asia/Kolkata` (IST, 12h/24h clear labeling)

---

## 1. Design System & Layout Shell

### 1.1 Design Tokens

- **Color Palette:** Neutral slate canvas (`#F8FAFC` light background, `#FFFFFF` elevated cards, `#0F172A` primary ink, `#475569` secondary text), Indigo/Blue primary accent (`#2563EB`), semantic status tokens:
  - Success / Approved / Done / Checked-In: Emerald (`#10B981`)
  - Warning / Pending / On-Break / In-Review: Amber (`#F59E0B`)
  - Danger / Blocked / Overdue / Rejected / Incomplete: Rose (`#EF4444`)
  - Neutral / Draft / Backlog / Archived: Slate (`#64748B`)
- **Typography:** `Inter` (UI) + `JetBrains Mono` (`tabular-nums` for timers, durations, employee/task codes, and financial amounts).
- **Spacing & Density:** 4px base grid; compact table rows (40px) with clear status pills; sticky table headers and action bars.

### 1.2 Responsive Breakpoints

- **Desktop (`>= 1024px`):** Fixed collapsible 240px left sidebar + sticky 56px top utility bar + scrollable fluid workspace (max-width 1440px).
- **Tablet (`768px - 1023px`):** Icon-collapsed 64px sidebar or slide-over drawer.
- **Mobile (`< 768px`):** Bottom quick-action bar (Home, Timer, Attendance, Tasks) + hamburger drawer for full navigation. Forms and dialogs adapt to full-screen sheets; tables switch to stacked summary cards on narrow viewports.

---

## 2. Navigation Architecture (Permission-Gated)

```text
ICMS Sidebar
├── Dashboard                    (Role-adaptive landing view)
├── Organization
│   ├── Employees                (employees:read_directory)
│   ├── Departments              (org:read)
│   └── Roles and Permissions    (roles:read)
├── CRM                          (crm:read)
│   ├── Leads
│   ├── Clients
│   ├── Contacts
│   └── Interactions
├── Projects                     (projects:read)
│   ├── All Projects             (projects:read_all / PM)
│   ├── My Projects              (projects:read)
│   ├── Milestones
│   └── Deliverables
├── Tasks                        (tasks:read)
│   ├── My Tasks
│   ├── All Tasks
│   └── Kanban Board
├── Time and Attendance
│   ├── My Timesheet             (worklogs:own)
│   ├── Team Timesheets          (worklogs:read_team / read_all)
│   ├── Attendance               (attendance:own / read_all)
│   ├── Leave                    (leave:own / read_all)
│   └── Approvals [badge]        (approvals:act)
├── Finance                      (finance:read)
├── Reports and Analytics        (reports:read_*)
├── Notifications [badge]        (Authenticated)
└── Settings                     (settings:manage)
```

### 2.1 Persistent Top Utility Bar

- **Left:** Breadcrumb + Mobile Sidebar Trigger.
- **Center/Right:**
  1. **Live Timer Pill** (if a timer is running, displays `PRJ-01 • 01:24:18 [Pause] [Stop]`; if idle, quick `[Start Timer]` trigger).
  2. **Attendance Status Pill** (e.g., `Checked In 09:34 IST` or `[Check In]` quick button).
  3. **Notification Bell** with unread count popover.
  4. **User Avatar Menu** (My Profile, Security & MFA, Active Sessions, Sign Out).

---

## 3. Major Screen Wireframes

### 3.1 Employee Dashboard (Desktop)

```text
+------------------+------------------------------------------------------------------+
| [ICMS]           | Dashboard   |  [● Timer: PRJ1-12 00:42:10 || ■]  [In: 09:32] [🔔] |
+------------------+------------------------------------------------------------------+
| > Dashboard      | Good Afternoon, [Name]                Today: Mon, 14 Dec (IST)   |
|   Organization   |                                                                  |
|   Projects       | +---------------------+ +-------------------+ +----------------+ |
|   Tasks          | | TODAY'S ATTENDANCE  | | ACTIVE TIMER      | | WEEKLY HOURS   | |
|   Time & Att.    | | Status: CHECKED_IN  | | PRJ1-12 API Auth  | | 18h 42m 15s    | |
|     My Timesheet | | In: 09:32 | Brk: 0m | | Running: 00:42:10 | | (Exact logged) | |
|     Attendance   | | [Start Brk] [Out]   | | [Pause]   [Stop]  | | Draft: 2 logs  | |
|     Leave        | +---------------------+ +-------------------+ +----------------+ |
|   Notifications  |                                                                  |
|                  | +---------------------------------------+ +--------------------+ |
|                  | | MY ASSIGNED TASKS (Priority / Due)    | | TODAY'S WORK LOGS  | |
|                  | | [HIGH] PRJ1-12 Auth Middleware  Due:15| | 09:40-11:15 PRJ1   | |
|                  | | [MED]  PRJ1-18 Login UI Form    Due:16| | 11:30-12:12 PRJ1   | |
|                  | | [View All Tasks ->]                   | | [+ Manual Entry]   | |
|                  | +---------------------------------------+ +--------------------+ |
|                  |                                                                  |
|                  | +---------------------------------------+ +--------------------+ |
|                  | | ASSIGNED PROJECTS                     | | LEAVE & SUBMISSIONS| |
|                  | | • Internal ICMS Platform (ACTIVE)     | | Pending Wk: Dec 07 | |
|                  | | • Client Portal Phase 1 (PLANNED)     | | Upcoming Leave: -  | |
|                  | +---------------------------------------+ +--------------------+ |
+------------------+------------------------------------------------------------------+
```

### 3.2 HR/Admin Dashboard

```text
+-------------------------------------------------------------------------------------+
| HR Operations Overview                                      [+ Add Employee]        |
| +----------------+ +----------------+ +----------------+ +------------------------+ |
| | TOTAL ACTIVE   | | PRESENT TODAY  | | ON LEAVE / ABS | | INCOMPLETE ATTENDANCE  | |
| |       4        | |       3        | |       0 / 1    | |      [!] 1 Flagged     | |
| +----------------+ +----------------+ +----------------+ +------------------------+ |
| +-----------------------------------------+ +-------------------------------------+ |
| | PENDING LEAVE & CORRECTION APPROVALS    | | ATTENDANCE SUMMARY (TODAY - IST)    | |
| | • [LEAVE] Member A - Sick (15 Dec)      | | Member A | In 09:30 | Net: 3h 10m    | |
| |   [Approve] [Reject]                    | | Member B | In 09:45 | On Break (12m)  | |
| | • [CORR]  Member C - Missed Out (11 Dec)| | Member C | Not Checked In           | |
| |   [Review Diff]                         | |                                     | |
| +-----------------------------------------+ +-------------------------------------+ |
| +---------------------------------------------------------------------------------+ |
| | PENDING WEEKLY TIMESHEETS (ORG VISIBILITY)                                      | |
| | Employee | Week | Total Hours | Assigned Reviewer | Status                      | |
| +---------------------------------------------------------------------------------+ |
+-------------------------------------------------------------------------------------+
```

### 3.3 Project Manager Dashboard

```text
+-------------------------------------------------------------------------------------+
| Project Delivery Overview                                   [+ New Project]         |
| +-----------------------------------------+ +-------------------------------------+ |
| | ASSIGNED PROJECTS & PROGRESS            | | ESTIMATED VS ACTUAL HOURS           | |
| | PRJ-01 Core App   [ACTIVE] 68% tasks    | | PRJ-01  Est: 160h | Act: 112.5h     | |
| | PRJ-02 CRM Tool   [PLANNED] 10% tasks   | | PRJ-02  Est:  80h | Act:   6.0h     | |
| +-----------------------------------------+ +-------------------------------------+ |
| +-----------------------------------------+ +-------------------------------------+ |
| | OVERDUE & BLOCKED TASKS                 | | TEAM ALLOCATION & PENDING REVIEWS   | |
| | [BLOCKED] PRJ1-09 Schema Review         | | Pending Timesheets: 2 submissions   | |
| | [OVERDUE] PRJ1-04 Docker Setup          | | [Open Approval Inbox ->]            | |
| +-----------------------------------------+ +-------------------------------------+ |
```

### 3.4 Weekly Timesheet & Timer Workspace (`/time/timesheet`)

```text
+-------------------------------------------------------------------------------------+
| My Timesheet   [< Prev]  Week: 14 Dec – 20 Dec 2026 (IST)  [Next >]   [DRAFT]       |
|                                                                                     |
| Active Timer Bar: [Project v] [Task v] [Activity v] [Description...] [▶ Start]      |
|-------------------------------------------------------------------------------------|
| Date       | Project | Task    | Activity | Mode  | Duration   | Billable | Status  |
|------------|---------|---------|----------|-------|------------|----------|---------|
| Mon 14 Dec | PRJ-01  | PRJ1-12 | DEV      | TIMER | 02:15:30 v | [✓]      | COMPL.  |
|   └─ Sessions: 09:40:12 – 11:10:00 (01:29:48) | 11:25:00 – 12:10:42 (00:45:42)      |
| Mon 14 Dec | PRJ-01  | —       | MEETING  | MAN.  | 00:30:00   | [ ]      | COMPL.  |
|-------------------------------------------------------------------------------------|
| Weekly Total: 02h 45m 30s (Exact)  | Billable: 02h 15m 30s   [Submit Weekly Sheet]  |
+-------------------------------------------------------------------------------------+
```

### 3.5 Kanban Board (`/tasks/kanban`)

```text
+-------------------------------------------------------------------------------------+
| Tasks: [All Projects v] [Assignee v] [Priority v]  View: [List] [Kanban*] [+ Task]  |
| +-------------+ +-------------+ +-------------+ +-------------+ +-------------+     |
| | BACKLOG (2) | | TODO (3)    | | IN PROG (2) | | IN REV (1)  | | BLOCKED (1) | ... |
| +-------------+ +-------------+ +-------------+ +-------------+ +-------------+     |
| | PRJ1-21     | | PRJ1-18     | | PRJ1-12     | | PRJ1-08     | | PRJ1-09     |     |
| | [LOW]       | | [MED]       | | [HIGH]      | | [MED]       | | [URGENT]    |     |
| | Export CSV  | | Login Form  | | Auth API    | | DB Migration| | [!] Dep: #8 |     |
| | Due: 22 Dec | | Due: 16 Dec | | Due: 15 Dec | | [Avatar]    | | [Avatar]    |     |
| +-------------+ +-------------+ +-------------+ +-------------+ +-------------+     |
+-------------------------------------------------------------------------------------+
```

---

## 4. Core User Workflows

1. **Employee Daily Workflow:** Login (with MFA if enabled) -> Click **Check In** on dashboard/top bar -> Open **My Tasks** -> Click **Start Timer** directly on a task row -> Pause/Resume during breaks (`Start Break` / `End Break` on attendance) -> Stop timer -> Check Out at end of day -> On Friday/Sunday, review weekly summary and click **Submit Weekly Timesheet**.
2. **HR/Admin Attendance Correction Workflow:** Sees `[!] 1 Incomplete Attendance` alert -> Opens flagged record -> Reviews missing check-out -> Initiates or reviews employee's `CorrectionRequest` with mandatory reason -> Verifies original vs. proposed timestamps side-by-side -> Approves -> Record updates `effectiveCheckOutAt`, recalculates `netOfficeSeconds`, clears incomplete flag, logs audit entry.
3. **Project Manager Workflow:** Creates Project linked to Client -> Allocates Team -> Breaks down Milestones & Tasks -> Monitors Kanban board & Blocked/Overdue alerts -> Opens **Approvals** inbox -> Reviews weekly timesheet logs -> Approves (locking logs) or Rejects with mandatory review comment.
4. **CRM Workflow:** Logs Lead -> Records Calls/Meetings & sets Follow-up Reminder -> Updates requirements -> Marks Lead `WON` -> Clicks **Convert to Client** -> Immediately links new Project to Client.
