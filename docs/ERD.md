# Entity-Relationship Diagram (ERD)

## Integrated Company Management System (ICMS)

This document provides the relational ER diagram for ICMS in editable Mermaid format, segmented into logical domains for readability alongside the full cross-domain relationships.

---

## 1. Identity, Organization & CRM Domain

```mermaid
erDiagram
    User ||--o{ UserRole : has
    Role ||--o{ UserRole : assigned_via
    Role ||--o{ RolePermission : grants
    Permission ||--o{ RolePermission : granted_to
    User ||--o{ Session : owns
    User ||--o| MFAConfiguration : secures
    User ||--o{ PasswordResetToken : requests
    User ||--o| Employee : links_to

    Department ||--o{ Employee : contains
    Designation ||--o{ Employee : classifies
    Employee ||--o{ Employee : reports_to
    Employee ||--o{ EmploymentContract : signs
    Employee ||--o{ EmployeeDocument : stores

    Employee ||--o{ Lead : owns
    Employee ||--o{ Client : manages
    Client ||--o{ ClientContact : has
    Lead ||--o| Client : converts_to
    Client ||--o{ Interaction : logs
    Lead ||--o{ Interaction : logs
    ClientContact ||--o{ Interaction : participates
```

---

## 2. Projects, Tasks, Timesheets, Attendance, Leave & Approvals

```mermaid
erDiagram
    Client ||--o{ Project : commissions
    Employee ||--o{ Project : manages
    Project ||--o{ ProjectMember : allocates
    Employee ||--o{ ProjectMember : participates
    Project ||--o{ Milestone : defines
    Milestone ||--o{ Deliverable : tracks
    Project ||--o{ Deliverable : owns
    Project ||--o{ ProjectDocument : stores

    Project ||--o{ Task : contains
    Milestone ||--o{ Task : groups
    Task ||--o{ Task : subtasks
    Task ||--o{ TaskAssignment : assigned_to
    Employee ||--o{ TaskAssignment : works_on
    Task ||--o{ TaskDependency : depends_on
    Task ||--o{ TaskComment : discusses
    Task ||--o{ TaskAttachment : attaches
    Task ||--o{ TaskStatusHistory : records

    Employee ||--o{ TimesheetSubmission : submits
    TimesheetSubmission ||--o{ WorkLog : bundles
    Employee ||--o{ WorkLog : logs
    Project ||--o{ WorkLog : receives
    Task ||--o{ WorkLog : tracks
    WorkLog ||--o{ TimeSession : contains

    Employee ||--o{ AttendanceRecord : marks
    AttendanceRecord ||--o{ AttendanceSession : spans
    AttendanceSession ||--o{ BreakSession : pauses_with

    Employee ||--o{ LeaveRequest : applies
    LeaveType ||--o{ LeaveRequest : categorizes

    Employee ||--o{ CorrectionRequest : requests
    AttendanceRecord ||--o{ CorrectionRequest : targets
    TimesheetSubmission ||--o{ CorrectionRequest : amends

    TimesheetSubmission ||--o{ Approval : reviewed_via
    LeaveRequest ||--o{ Approval : reviewed_via
    CorrectionRequest ||--o{ Approval : reviewed_via
    Employee ||--o{ Approval : decides
```

---

## 3. Finance Foundation & System Domain

```mermaid
erDiagram
    Project ||--o| BillingConfiguration : configures
    Project ||--o| ProjectBudget : allocates
    Project ||--o{ Expense : incurs
    Employee ||--o{ Expense : records

    Client ||--o{ Quotation : receives
    Lead ||--o{ Quotation : quotes
    Project ||--o{ Quotation : estimates
    Client ||--o{ Invoice : billed_to
    Project ||--o{ Invoice : bills
    Quotation ||--o{ Invoice : converts_to
    Invoice ||--o{ Payment : settles

    User ||--o{ Notification : receives
    User ||--o{ AuditLog : triggers
```
