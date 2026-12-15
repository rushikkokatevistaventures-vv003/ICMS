# Database Design Document

## Integrated Company Management System (ICMS)

**Document Version:** 1.0  
**Database Engine:** PostgreSQL 16  
**ORM:** Prisma ORM  
**Primary Keys:** UUID (`@default(uuid())` / `gen_random_uuid()`)  
**Timestamp Standard:** `TIMESTAMPTZ` (UTC) for instants; `DATE` for `Asia/Kolkata` business dates.

---

## 1. Design Principles

1. **Single Unified Workforce Table:** Full-time employees, interns, and freelancers are stored in `employees` differentiated by `employment_type`.
2. **Temporal Integrity:** All instant timestamps (`created_at`, `updated_at`, `started_at`, `ended_at`, `check_in_at`, `check_out_at`) are stored in UTC (`TIMESTAMPTZ`). Calendar boundaries (`attendance_date`, `week_start_date`, `leave_start_date`, `holiday_date`) use `DATE` computed in `Asia/Kolkata`.
3. **Database-Enforced Invariants:** Critical rules (single active timer per employee, unique attendance record per employee per date, no self-approval check constraints) are enforced at the PostgreSQL layer via unique/partial indexes and `CHECK` constraints—not only in application code.
4. **Historical Preservation:** Core records are never hard-deleted once referenced (`is_active` / `status` / `archived_at` used instead). Original attendance timestamps and locked timesheet snapshots are preserved alongside corrections.

---

## 2. Schema & Entity Catalog

### 2.1 Identity & Access Management

#### `users`

| Column                  | Type           | Constraints                  | Notes                          |
| :---------------------- | :------------- | :--------------------------- | :----------------------------- |
| `id`                    | `UUID`         | `PK`                         |                                |
| `email`                 | `VARCHAR(255)` | `UNIQUE, NOT NULL`           | Normalized lowercase           |
| `password_hash`         | `TEXT`         | `NOT NULL`                   | Argon2id hash                  |
| `status`                | `UserStatus`   | `NOT NULL, DEFAULT 'ACTIVE'` | `ACTIVE`, `LOCKED`, `DISABLED` |
| `failed_login_attempts` | `INT`          | `NOT NULL, DEFAULT 0`        | Reset on success               |
| `locked_until`          | `TIMESTAMPTZ`  | `NULL`                       | Temporary brute-force lockout  |
| `must_change_password`  | `BOOLEAN`      | `NOT NULL, DEFAULT true`     | Admin-created initial password |
| `last_login_at`         | `TIMESTAMPTZ`  | `NULL`                       |                                |
| `created_at`            | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`    |                                |
| `updated_at`            | `TIMESTAMPTZ`  | `NOT NULL`                   |                                |

#### `roles`

| Column        | Type           | Constraints               | Notes                                                               |
| :------------ | :------------- | :------------------------ | :------------------------------------------------------------------ |
| `id`          | `UUID`         | `PK`                      |                                                                     |
| `code`        | `VARCHAR(50)`  | `UNIQUE, NOT NULL`        | `SUPER_ADMIN`, `HR_ADMIN`, `PROJECT_MANAGER`, `EMPLOYEE`, `FINANCE` |
| `name`        | `VARCHAR(100)` | `NOT NULL`                | Human-readable display name                                         |
| `description` | `TEXT`         | `NULL`                    |                                                                     |
| `is_system`   | `BOOLEAN`      | `NOT NULL, DEFAULT true`  | Prevents accidental deletion                                        |
| `created_at`  | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()` |                                                                     |

#### `permissions`

| Column        | Type           | Constraints        | Notes                                                |
| :------------ | :------------- | :----------------- | :--------------------------------------------------- |
| `id`          | `UUID`         | `PK`               |                                                      |
| `key`         | `VARCHAR(100)` | `UNIQUE, NOT NULL` | e.g., `timesheets:approve`, `employees:read_private` |
| `module`      | `VARCHAR(50)`  | `NOT NULL`         | Grouping key                                         |
| `description` | `TEXT`         | `NULL`             |                                                      |

#### `role_permissions`

| Column          | Type   | Constraints                          | Notes                                   |
| :-------------- | :----- | :----------------------------------- | :-------------------------------------- |
| `role_id`       | `UUID` | `PK, FK -> roles.id (CASCADE)`       | Composite PK `(role_id, permission_id)` |
| `permission_id` | `UUID` | `PK, FK -> permissions.id (CASCADE)` |                                         |

#### `user_roles`

| Column                           | Type          | Constraints                           | Notes |
| :------------------------------- | :------------ | :------------------------------------ | :---- |
| `id`                             | `UUID`        | `PK`                                  |       |
| `user_id`                        | `UUID`        | `FK -> users.id (CASCADE), NOT NULL`  |       |
| `role_id`                        | `UUID`        | `FK -> roles.id (RESTRICT), NOT NULL` |       |
| `assigned_by_id`                 | `UUID`        | `FK -> users.id, NULL`                |       |
| `assigned_at`                    | `TIMESTAMPTZ` | `NOT NULL, DEFAULT now()`             |       |
| **Unique:** `(user_id, role_id)` |               |                                       |       |

#### `sessions`

| Column           | Type               | Constraints                          | Notes                                                       |
| :--------------- | :----------------- | :----------------------------------- | :---------------------------------------------------------- |
| `id`             | `UUID`             | `PK`                                 |                                                             |
| `user_id`        | `UUID`             | `FK -> users.id (CASCADE), NOT NULL` |                                                             |
| `token_hash`     | `CHAR(64)`         | `UNIQUE, NOT NULL`                   | SHA-256 of opaque session cookie token                      |
| `auth_state`     | `SessionAuthState` | `NOT NULL`                           | `PARTIAL_MFA`, `MFA_SETUP_REQUIRED`, `AUTHENTICATED`        |
| `ip_address`     | `VARCHAR(45)`      | `NULL`                               | IPv4/IPv6                                                   |
| `user_agent`     | `TEXT`             | `NULL`                               |                                                             |
| `expires_at`     | `TIMESTAMPTZ`      | `NOT NULL`                           | Sliding/absolute expiry                                     |
| `last_active_at` | `TIMESTAMPTZ`      | `NOT NULL`                           |                                                             |
| `revoked_at`     | `TIMESTAMPTZ`      | `NULL`                               | Non-null = invalidated                                      |
| `revoked_reason` | `VARCHAR(100)`     | `NULL`                               | `LOGOUT`, `PASSWORD_RESET`, `ADMIN_REVOKED`, `ROLE_CHANGED` |
| `created_at`     | `TIMESTAMPTZ`      | `NOT NULL, DEFAULT now()`            |                                                             |

#### `mfa_configurations`

| Column                  | Type          | Constraints                                  | Notes                                               |
| :---------------------- | :------------ | :------------------------------------------- | :-------------------------------------------------- |
| `id`                    | `UUID`        | `PK`                                         |                                                     |
| `user_id`               | `UUID`        | `UNIQUE, FK -> users.id (CASCADE), NOT NULL` | 1:1 with User                                       |
| `totp_secret_encrypted` | `TEXT`        | `NOT NULL`                                   | AES-256-GCM encrypted Base32 secret                 |
| `is_enabled`            | `BOOLEAN`     | `NOT NULL, DEFAULT false`                    | True only after TOTP verification                   |
| `verified_at`           | `TIMESTAMPTZ` | `NULL`                                       |                                                     |
| `recovery_codes_hash`   | `JSONB`       | `NOT NULL, DEFAULT '[]'`                     | Array of `{ hash, usedAt }` Argon2id/SHA-256 hashes |
| `updated_at`            | `TIMESTAMPTZ` | `NOT NULL`                                   |                                                     |

#### `password_reset_tokens`

| Column       | Type          | Constraints                          | Notes                       |
| :----------- | :------------ | :----------------------------------- | :-------------------------- |
| `id`         | `UUID`        | `PK`                                 |                             |
| `user_id`    | `UUID`        | `FK -> users.id (CASCADE), NOT NULL` |                             |
| `token_hash` | `CHAR(64)`    | `UNIQUE, NOT NULL`                   | SHA-256 of single-use token |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL`                           | Short-lived (e.g. 15 mins)  |
| `used_at`    | `TIMESTAMPTZ` | `NULL`                               | Enforces single-use         |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL, DEFAULT now()`            |                             |

---

### 2.2 Organization & Employee Management

#### `departments`

| Column             | Type           | Constraints                           | Notes                    |
| :----------------- | :------------- | :------------------------------------ | :----------------------- |
| `id`               | `UUID`         | `PK`                                  |                          |
| `code`             | `VARCHAR(30)`  | `UNIQUE, NOT NULL`                    | e.g., `ENG`, `HR`, `OPS` |
| `name`             | `VARCHAR(100)` | `UNIQUE, NOT NULL`                    |                          |
| `head_employee_id` | `UUID`         | `FK -> employees.id (SET NULL), NULL` | Optional dept head       |
| `is_active`        | `BOOLEAN`      | `NOT NULL, DEFAULT true`              |                          |
| `created_at`       | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`             |                          |

#### `designations`

| Column      | Type           | Constraints              | Notes                                   |
| :---------- | :------------- | :----------------------- | :-------------------------------------- |
| `id`        | `UUID`         | `PK`                     |                                         |
| `title`     | `VARCHAR(100)` | `UNIQUE, NOT NULL`       | e.g., `Software Engineer`, `HR Manager` |
| `level`     | `INT`          | `NULL`                   | Optional seniority ordering             |
| `is_active` | `BOOLEAN`      | `NOT NULL, DEFAULT true` |                                         |

#### `employees`

| Column                 | Type               | Constraints                               | Notes                                                            |
| :--------------------- | :----------------- | :---------------------------------------- | :--------------------------------------------------------------- |
| `id`                   | `UUID`             | `PK`                                      |                                                                  |
| `user_id`              | `UUID`             | `UNIQUE, FK -> users.id (SET NULL), NULL` | Linked auth account                                              |
| `employee_code`        | `VARCHAR(30)`      | `UNIQUE, NOT NULL`                        | Business ID (e.g. `EMP-0001`)                                    |
| `full_name`            | `VARCHAR(150)`     | `NOT NULL`                                |                                                                  |
| `work_email`           | `VARCHAR(255)`     | `UNIQUE, NOT NULL`                        |                                                                  |
| `personal_email`       | `VARCHAR(255)`     | `NULL`                                    | Restricted HR-only                                               |
| `phone`                | `VARCHAR(30)`      | `NULL`                                    |                                                                  |
| `department_id`        | `UUID`             | `FK -> departments.id (RESTRICT), NULL`   |                                                                  |
| `designation_id`       | `UUID`             | `FK -> designations.id (RESTRICT), NULL`  |                                                                  |
| `reporting_manager_id` | `UUID`             | `FK -> employees.id (SET NULL), NULL`     | Self-referencing hierarchy; `CHECK (id <> reporting_manager_id)` |
| `joining_date`         | `DATE`             | `NOT NULL`                                | `Asia/Kolkata` business date                                     |
| `exit_date`            | `DATE`             | `NULL`                                    |                                                                  |
| `employment_type`      | `EmploymentType`   | `NOT NULL`                                | `FULL_TIME`, `INTERN`, `FREELANCER`                              |
| `employment_status`    | `EmploymentStatus` | `NOT NULL, DEFAULT 'ACTIVE'`              | `ONBOARDING`, `ACTIVE`, `ON_NOTICE`, `INACTIVE`, `TERMINATED`    |
| `created_at`           | `TIMESTAMPTZ`      | `NOT NULL, DEFAULT now()`                 |                                                                  |
| `updated_at`           | `TIMESTAMPTZ`      | `NOT NULL`                                |                                                                  |

#### `employment_contracts`

| Column                  | Type             | Constraints                               | Notes                                                    |
| :---------------------- | :--------------- | :---------------------------------------- | :------------------------------------------------------- |
| `id`                    | `UUID`           | `PK`                                      |                                                          |
| `employee_id`           | `UUID`           | `FK -> employees.id (RESTRICT), NOT NULL` |                                                          |
| `contract_type`         | `EmploymentType` | `NOT NULL`                                | Mirrors `FULL_TIME`, `INTERN`, `FREELANCER`              |
| `title`                 | `VARCHAR(150)`   | `NOT NULL`                                | e.g., `Full-Time Offer 2026`                             |
| `start_date`            | `DATE`           | `NOT NULL`                                |                                                          |
| `end_date`              | `DATE`           | `NULL`                                    | Null = indefinite/permanent                              |
| `terms_summary`         | `TEXT`           | `NULL`                                    |                                                          |
| `compensation_amount`   | `DECIMAL(14,2)`  | `NULL`                                    | Strictly HR/Admin & Finance/SuperAdmin policy gated      |
| `compensation_currency` | `CHAR(3)`        | `NOT NULL, DEFAULT 'INR'`                 |                                                          |
| `compensation_cycle`    | `VARCHAR(20)`    | `NULL`                                    | `MONTHLY`, `HOURLY`, `FIXED`, `STIPEND`                  |
| `status`                | `ContractStatus` | `NOT NULL, DEFAULT 'ACTIVE'`              | `DRAFT`, `ACTIVE`, `EXPIRED`, `TERMINATED`, `SUPERSEDED` |
| `document_storage_key`  | `TEXT`           | `NULL`                                    | Signed contract PDF                                      |
| `created_at`            | `TIMESTAMPTZ`    | `NOT NULL, DEFAULT now()`                 |                                                          |

#### `employee_documents`

| Column           | Type           | Constraints                               | Notes                                             |
| :--------------- | :------------- | :---------------------------------------- | :------------------------------------------------ |
| `id`             | `UUID`         | `PK`                                      |                                                   |
| `employee_id`    | `UUID`         | `FK -> employees.id (RESTRICT), NOT NULL` |                                                   |
| `category`       | `VARCHAR(50)`  | `NOT NULL`                                | `ID_PROOF`, `OFFER_LETTER`, `NDA`, `TAX`, `OTHER` |
| `file_name`      | `VARCHAR(255)` | `NOT NULL`                                | Original sanitized filename                       |
| `mime_type`      | `VARCHAR(100)` | `NOT NULL`                                |                                                   |
| `size_bytes`     | `BIGINT`       | `NOT NULL`                                |                                                   |
| `storage_key`    | `TEXT`         | `UNIQUE, NOT NULL`                        | Server-generated UUID key                         |
| `uploaded_by_id` | `UUID`         | `FK -> users.id (RESTRICT), NOT NULL`     |                                                   |
| `created_at`     | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`                 |                                                   |

---

### 2.3 Client Relationship Management (CRM)

#### `clients`

| Column             | Type           | Constraints                           | Notes                                                  |
| :----------------- | :------------- | :------------------------------------ | :----------------------------------------------------- |
| `id`               | `UUID`         | `PK`                                  |                                                        |
| `client_code`      | `VARCHAR(30)`  | `UNIQUE, NOT NULL`                    | e.g. `CLI-0001`                                        |
| `name`             | `VARCHAR(200)` | `NOT NULL`                            | Legal/display company name                             |
| `industry`         | `VARCHAR(100)` | `NULL`                                |                                                        |
| `website`          | `VARCHAR(255)` | `NULL`                                |                                                        |
| `address`          | `TEXT`         | `NULL`                                |                                                        |
| `status`           | `ClientStatus` | `NOT NULL, DEFAULT 'PROSPECT'`        | `PROSPECT`, `ACTIVE`, `ON_HOLD`, `INACTIVE`, `CHURNED` |
| `account_owner_id` | `UUID`         | `FK -> employees.id (SET NULL), NULL` | Internal owner                                         |
| `notes`            | `TEXT`         | `NULL`                                |                                                        |
| `created_at`       | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`             |                                                        |
| `updated_at`       | `TIMESTAMPTZ`  | `NOT NULL`                            |                                                        |

#### `client_contacts`

| Column       | Type           | Constraints                            | Notes |
| :----------- | :------------- | :------------------------------------- | :---- |
| `id`         | `UUID`         | `PK`                                   |       |
| `client_id`  | `UUID`         | `FK -> clients.id (CASCADE), NOT NULL` |       |
| `full_name`  | `VARCHAR(150)` | `NOT NULL`                             |       |
| `role_title` | `VARCHAR(100)` | `NULL`                                 |       |
| `email`      | `VARCHAR(255)` | `NULL`                                 |       |
| `phone`      | `VARCHAR(30)`  | `NULL`                                 |       |
| `is_primary` | `BOOLEAN`      | `NOT NULL, DEFAULT false`              |       |
| `is_active`  | `BOOLEAN`      | `NOT NULL, DEFAULT true`               |       |
| `created_at` | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`              |       |

#### `leads`

| Column                 | Type            | Constraints                           | Notes                                                                          |
| :--------------------- | :-------------- | :------------------------------------ | :----------------------------------------------------------------------------- |
| `id`                   | `UUID`          | `PK`                                  |                                                                                |
| `title`                | `VARCHAR(200)`  | `NOT NULL`                            | Opportunity title                                                              |
| `company_name`         | `VARCHAR(200)`  | `NOT NULL`                            |                                                                                |
| `contact_name`         | `VARCHAR(150)`  | `NULL`                                |                                                                                |
| `contact_email`        | `VARCHAR(255)`  | `NULL`                                |                                                                                |
| `contact_phone`        | `VARCHAR(30)`   | `NULL`                                |                                                                                |
| `source`               | `VARCHAR(80)`   | `NULL`                                | `REFERRAL`, `INBOUND`, `OUTBOUND`, `PARTNER`, `OTHER`                          |
| `stage`                | `LeadStage`     | `NOT NULL, DEFAULT 'NEW'`             | `NEW`, `CONTACTED`, `QUALIFIED`, `PROPOSAL_SENT`, `NEGOTIATION`, `WON`, `LOST` |
| `estimated_value`      | `DECIMAL(14,2)` | `NULL`                                |                                                                                |
| `currency`             | `CHAR(3)`       | `NOT NULL, DEFAULT 'INR'`             |                                                                                |
| `owner_id`             | `UUID`          | `FK -> employees.id (SET NULL), NULL` |                                                                                |
| `converted_client_id`  | `UUID`          | `FK -> clients.id (SET NULL), NULL`   | Set when converted (`WON`)                                                     |
| `lost_reason`          | `TEXT`          | `NULL`                                |                                                                                |
| `requirements_summary` | `TEXT`          | `NULL`                                | Initial client requirements                                                    |
| `created_at`           | `TIMESTAMPTZ`   | `NOT NULL, DEFAULT now()`             |                                                                                |
| `updated_at`           | `TIMESTAMPTZ`   | `NOT NULL`                            |                                                                                |

#### `interactions`

| Column                | Type              | Constraints                                 | Notes                                                      |
| :-------------------- | :---------------- | :------------------------------------------ | :--------------------------------------------------------- |
| `id`                  | `UUID`            | `PK`                                        |                                                            |
| `client_id`           | `UUID`            | `FK -> clients.id (CASCADE), NULL`          | Either `client_id` or `lead_id` must be non-null (`CHECK`) |
| `lead_id`             | `UUID`            | `FK -> leads.id (CASCADE), NULL`            |                                                            |
| `client_contact_id`   | `UUID`            | `FK -> client_contacts.id (SET NULL), NULL` |                                                            |
| `type`                | `InteractionType` | `NOT NULL`                                  | `CALL`, `EMAIL`, `MEETING`, `NOTE`, `PROPOSAL`             |
| `subject`             | `VARCHAR(200)`    | `NOT NULL`                                  |                                                            |
| `summary`             | `TEXT`            | `NOT NULL`                                  | Meeting notes / requirement details                        |
| `occurred_at`         | `TIMESTAMPTZ`     | `NOT NULL`                                  | UTC instant                                                |
| `follow_up_at`        | `TIMESTAMPTZ`     | `NULL`                                      | Triggers follow-up reminder                                |
| `follow_up_completed` | `BOOLEAN`         | `NOT NULL, DEFAULT false`                   |                                                            |
| `recorded_by_id`      | `UUID`            | `FK -> employees.id (RESTRICT), NOT NULL`   |                                                            |
| `created_at`          | `TIMESTAMPTZ`     | `NOT NULL, DEFAULT now()`                   |                                                            |

---

### 2.4 Project Management

#### `projects`

| Column                | Type            | Constraints                               | Notes                                                                         |
| :-------------------- | :-------------- | :---------------------------------------- | :---------------------------------------------------------------------------- |
| `id`                  | `UUID`          | `PK`                                      |                                                                               |
| `project_code`        | `VARCHAR(30)`   | `UNIQUE, NOT NULL`                        | e.g. `PRJ-0001`                                                               |
| `name`                | `VARCHAR(200)`  | `NOT NULL`                                |                                                                               |
| `description`         | `TEXT`          | `NULL`                                    |                                                                               |
| `client_id`           | `UUID`          | `FK -> clients.id (RESTRICT), NULL`       | Null allowed for internal projects                                            |
| `project_manager_id`  | `UUID`          | `FK -> employees.id (RESTRICT), NOT NULL` | Assigned PM                                                                   |
| `status`              | `ProjectStatus` | `NOT NULL, DEFAULT 'DRAFT'`               | `DRAFT`, `PLANNED`, `ACTIVE`, `ON_HOLD`, `COMPLETED`, `CANCELLED`, `ARCHIVED` |
| `start_date`          | `DATE`          | `NULL`                                    |                                                                               |
| `deadline`            | `DATE`          | `NULL`                                    |                                                                               |
| `estimated_hours`     | `DECIMAL(10,2)` | `NULL`                                    |                                                                               |
| `is_billable_default` | `BOOLEAN`       | `NOT NULL, DEFAULT true`                  | Default for new work logs                                                     |
| `created_at`          | `TIMESTAMPTZ`   | `NOT NULL, DEFAULT now()`                 |                                                                               |
| `updated_at`          | `TIMESTAMPTZ`   | `NOT NULL`                                |                                                                               |

#### `project_members`

| Column                                                                   | Type          | Constraints                               | Notes                                           |
| :----------------------------------------------------------------------- | :------------ | :---------------------------------------- | :---------------------------------------------- |
| `id`                                                                     | `UUID`        | `PK`                                      |                                                 |
| `project_id`                                                             | `UUID`        | `FK -> projects.id (CASCADE), NOT NULL`   |                                                 |
| `employee_id`                                                            | `UUID`        | `FK -> employees.id (RESTRICT), NOT NULL` |                                                 |
| `project_role`                                                           | `VARCHAR(80)` | `NOT NULL, DEFAULT 'MEMBER'`              | `LEAD`, `DEVELOPER`, `DESIGNER`, `QA`, `MEMBER` |
| `allocation_percent`                                                     | `INT`         | `NULL`                                    | `CHECK (allocation_percent BETWEEN 1 AND 100)`  |
| `assigned_at`                                                            | `DATE`        | `NOT NULL`                                |                                                 |
| `removed_at`                                                             | `DATE`        | `NULL`                                    | Preserves historical allocation                 |
| `is_active`                                                              | `BOOLEAN`     | `NOT NULL, DEFAULT true`                  |                                                 |
| **Unique (Partial):** `(project_id, employee_id) WHERE is_active = true` |               |                                           |                                                 |

#### `milestones`

| Column         | Type              | Constraints                             | Notes                                                         |
| :------------- | :---------------- | :-------------------------------------- | :------------------------------------------------------------ |
| `id`           | `UUID`            | `PK`                                    |                                                               |
| `project_id`   | `UUID`            | `FK -> projects.id (CASCADE), NOT NULL` |                                                               |
| `title`        | `VARCHAR(200)`    | `NOT NULL`                              |                                                               |
| `description`  | `TEXT`            | `NULL`                                  |                                                               |
| `due_date`     | `DATE`            | `NULL`                                  |                                                               |
| `status`       | `MilestoneStatus` | `NOT NULL, DEFAULT 'PLANNED'`           | `PLANNED`, `IN_PROGRESS`, `COMPLETED`, `DELAYED`, `CANCELLED` |
| `completed_at` | `TIMESTAMPTZ`     | `NULL`                                  |                                                               |
| `sort_order`   | `INT`             | `NOT NULL, DEFAULT 0`                   |                                                               |

#### `deliverables`

| Column         | Type                | Constraints                             | Notes                                                         |
| :------------- | :------------------ | :-------------------------------------- | :------------------------------------------------------------ |
| `id`           | `UUID`              | `PK`                                    |                                                               |
| `project_id`   | `UUID`              | `FK -> projects.id (CASCADE), NOT NULL` |                                                               |
| `milestone_id` | `UUID`              | `FK -> milestones.id (SET NULL), NULL`  |                                                               |
| `title`        | `VARCHAR(200)`      | `NOT NULL`                              |                                                               |
| `description`  | `TEXT`              | `NULL`                                  |                                                               |
| `due_date`     | `DATE`              | `NULL`                                  |                                                               |
| `status`       | `DeliverableStatus` | `NOT NULL, DEFAULT 'PENDING'`           | `PENDING`, `IN_PROGRESS`, `SUBMITTED`, `ACCEPTED`, `REJECTED` |
| `accepted_at`  | `TIMESTAMPTZ`       | `NULL`                                  |                                                               |

#### `project_documents`

| Column           | Type           | Constraints                               | Notes                                               |
| :--------------- | :------------- | :---------------------------------------- | :-------------------------------------------------- |
| `id`             | `UUID`         | `PK`                                      |                                                     |
| `project_id`     | `UUID`         | `FK -> projects.id (CASCADE), NOT NULL`   |                                                     |
| `title`          | `VARCHAR(200)` | `NOT NULL`                                |                                                     |
| `doc_type`       | `VARCHAR(50)`  | `NOT NULL`                                | `SPEC`, `ARCHITECTURE`, `PROPOSAL`, `LINK`, `OTHER` |
| `external_url`   | `TEXT`         | `NULL`                                    |                                                     |
| `storage_key`    | `TEXT`         | `NULL`                                    |                                                     |
| `mime_type`      | `VARCHAR(100)` | `NULL`                                    |                                                     |
| `size_bytes`     | `BIGINT`       | `NULL`                                    |                                                     |
| `uploaded_by_id` | `UUID`         | `FK -> employees.id (RESTRICT), NOT NULL` |                                                     |
| `created_at`     | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`                 |                                                     |

---

### 2.5 Task Management

#### `tasks`

| Column            | Type           | Constraints                               | Notes                                                                         |
| :---------------- | :------------- | :---------------------------------------- | :---------------------------------------------------------------------------- |
| `id`              | `UUID`         | `PK`                                      |                                                                               |
| `task_code`       | `VARCHAR(30)`  | `UNIQUE, NOT NULL`                        | e.g. `PRJ1-101`                                                               |
| `project_id`      | `UUID`         | `FK -> projects.id (CASCADE), NOT NULL`   |                                                                               |
| `milestone_id`    | `UUID`         | `FK -> milestones.id (SET NULL), NULL`    |                                                                               |
| `parent_task_id`  | `UUID`         | `FK -> tasks.id (CASCADE), NULL`          | Subtasks support; `CHECK (id <> parent_task_id)`                              |
| `title`           | `VARCHAR(250)` | `NOT NULL`                                |                                                                               |
| `description`     | `TEXT`         | `NULL`                                    |                                                                               |
| `priority`        | `TaskPriority` | `NOT NULL, DEFAULT 'MEDIUM'`              | `LOW`, `MEDIUM`, `HIGH`, `URGENT`                                             |
| `status`          | `TaskStatus`   | `NOT NULL, DEFAULT 'TODO'`                | `BACKLOG`, `TODO`, `IN_PROGRESS`, `IN_REVIEW`, `BLOCKED`, `DONE`, `CANCELLED` |
| `start_date`      | `DATE`         | `NULL`                                    |                                                                               |
| `due_date`        | `DATE`         | `NULL`                                    |                                                                               |
| `estimated_hours` | `DECIMAL(8,2)` | `NULL`                                    |                                                                               |
| `board_position`  | `INT`          | `NOT NULL, DEFAULT 0`                     | Ordering inside Kanban column                                                 |
| `created_by_id`   | `UUID`         | `FK -> employees.id (RESTRICT), NOT NULL` |                                                                               |
| `completed_at`    | `TIMESTAMPTZ`  | `NULL`                                    |                                                                               |
| `created_at`      | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`                 |                                                                               |
| `updated_at`      | `TIMESTAMPTZ`  | `NOT NULL`                                |                                                                               |

#### `task_assignments`

| Column           | Type          | Constraints                           | Notes                                 |
| :--------------- | :------------ | :------------------------------------ | :------------------------------------ |
| `task_id`        | `UUID`        | `PK, FK -> tasks.id (CASCADE)`        | Composite PK `(task_id, employee_id)` |
| `employee_id`    | `UUID`        | `PK, FK -> employees.id (RESTRICT)`   |                                       |
| `assigned_by_id` | `UUID`        | `FK -> employees.id (SET NULL), NULL` |                                       |
| `assigned_at`    | `TIMESTAMPTZ` | `NOT NULL, DEFAULT now()`             |                                       |

#### `task_dependencies`

| Column               | Type          | Constraints                    | Notes                                                  |
| :------------------- | :------------ | :----------------------------- | :----------------------------------------------------- |
| `task_id`            | `UUID`        | `PK, FK -> tasks.id (CASCADE)` | Blocked task                                           |
| `depends_on_task_id` | `UUID`        | `PK, FK -> tasks.id (CASCADE)` | Blocking task; `CHECK (task_id <> depends_on_task_id)` |
| `dependency_type`    | `VARCHAR(30)` | `NOT NULL, DEFAULT 'BLOCKS'`   |                                                        |

#### `task_comments`

| Column       | Type          | Constraints                               | Notes |
| :----------- | :------------ | :---------------------------------------- | :---- |
| `id`         | `UUID`        | `PK`                                      |       |
| `task_id`    | `UUID`        | `FK -> tasks.id (CASCADE), NOT NULL`      |       |
| `author_id`  | `UUID`        | `FK -> employees.id (RESTRICT), NOT NULL` |       |
| `body`       | `TEXT`        | `NOT NULL`                                |       |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL, DEFAULT now()`                 |       |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL`                                |       |

#### `task_attachments`

| Column           | Type           | Constraints                               | Notes |
| :--------------- | :------------- | :---------------------------------------- | :---- |
| `id`             | `UUID`         | `PK`                                      |       |
| `task_id`        | `UUID`         | `FK -> tasks.id (CASCADE), NOT NULL`      |       |
| `file_name`      | `VARCHAR(255)` | `NOT NULL`                                |       |
| `mime_type`      | `VARCHAR(100)` | `NOT NULL`                                |       |
| `size_bytes`     | `BIGINT`       | `NOT NULL`                                |       |
| `storage_key`    | `TEXT`         | `UNIQUE, NOT NULL`                        |       |
| `uploaded_by_id` | `UUID`         | `FK -> employees.id (RESTRICT), NOT NULL` |       |
| `created_at`     | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`                 |       |

#### `task_status_history`

| Column          | Type          | Constraints                               | Notes            |
| :-------------- | :------------ | :---------------------------------------- | :--------------- |
| `id`            | `UUID`        | `PK`                                      |                  |
| `task_id`       | `UUID`        | `FK -> tasks.id (CASCADE), NOT NULL`      |                  |
| `from_status`   | `TaskStatus`  | `NULL`                                    | Null on creation |
| `to_status`     | `TaskStatus`  | `NOT NULL`                                |                  |
| `changed_by_id` | `UUID`        | `FK -> employees.id (RESTRICT), NOT NULL` |                  |
| `comment`       | `TEXT`        | `NULL`                                    |                  |
| `changed_at`    | `TIMESTAMPTZ` | `NOT NULL, DEFAULT now()`                 |                  |

---

### 2.6 Timesheets & Time Tracking

#### `timesheet_submissions`

| Column                                       | Type              | Constraints                               | Notes                                                                    |
| :------------------------------------------- | :---------------- | :---------------------------------------- | :----------------------------------------------------------------------- |
| `id`                                         | `UUID`            | `PK`                                      |                                                                          |
| `employee_id`                                | `UUID`            | `FK -> employees.id (RESTRICT), NOT NULL` |                                                                          |
| `week_start_date`                            | `DATE`            | `NOT NULL`                                | Monday in `Asia/Kolkata`                                                 |
| `week_end_date`                              | `DATE`            | `NOT NULL`                                | Sunday in `Asia/Kolkata` (`CHECK (week_end_date = week_start_date + 6)`) |
| `total_seconds`                              | `INT`             | `NOT NULL, DEFAULT 0`                     | Exact sum of linked work log seconds (no rounding)                       |
| `billable_seconds`                           | `INT`             | `NOT NULL, DEFAULT 0`                     |                                                                          |
| `status`                                     | `TimesheetStatus` | `NOT NULL, DEFAULT 'DRAFT'`               | `DRAFT`, `SUBMITTED`, `APPROVED`, `REJECTED`, `LOCKED`                   |
| `submitted_at`                               | `TIMESTAMPTZ`     | `NULL`                                    |                                                                          |
| `locked_at`                                  | `TIMESTAMPTZ`     | `NULL`                                    | Set upon approval                                                        |
| `reviewer_comment`                           | `TEXT`            | `NULL`                                    | Mandatory on rejection                                                   |
| `created_at`                                 | `TIMESTAMPTZ`     | `NOT NULL, DEFAULT now()`                 |                                                                          |
| `updated_at`                                 | `TIMESTAMPTZ`     | `NOT NULL`                                |                                                                          |
| **Unique:** `(employee_id, week_start_date)` |                   |                                           | One weekly submission per employee per week                              |

#### `work_logs`

| Column                    | Type               | Constraints                                       | Notes                                                                         |
| :------------------------ | :----------------- | :------------------------------------------------ | :---------------------------------------------------------------------------- |
| `id`                      | `UUID`             | `PK`                                              |                                                                               |
| `employee_id`             | `UUID`             | `FK -> employees.id (RESTRICT), NOT NULL`         |                                                                               |
| `project_id`              | `UUID`             | `FK -> projects.id (RESTRICT), NOT NULL`          |                                                                               |
| `task_id`                 | `UUID`             | `FK -> tasks.id (SET NULL), NULL`                 | Optional task link                                                            |
| `timesheet_submission_id` | `UUID`             | `FK -> timesheet_submissions.id (SET NULL), NULL` | Assigned on weekly bundling/submission                                        |
| `work_date`               | `DATE`             | `NOT NULL`                                        | Business date in `Asia/Kolkata`                                               |
| `activity_type`           | `VARCHAR(50)`      | `NOT NULL`                                        | `DEVELOPMENT`, `DESIGN`, `TESTING`, `MEETING`, `RESEARCH`, `SUPPORT`, `OTHER` |
| `description`             | `TEXT`             | `NOT NULL`                                        |                                                                               |
| `comments`                | `TEXT`             | `NULL`                                            |                                                                               |
| `is_billable`             | `BOOLEAN`          | `NOT NULL, DEFAULT true`                          |                                                                               |
| `entry_mode`              | `WorkLogEntryMode` | `NOT NULL`                                        | `TIMER`, `MANUAL`                                                             |
| `status`                  | `WorkLogStatus`    | `NOT NULL, DEFAULT 'IN_PROGRESS'`                 | `IN_PROGRESS`, `COMPLETED`, `SUBMITTED`, `APPROVED`, `REJECTED`, `LOCKED`     |
| `total_seconds`           | `INT`              | `NOT NULL, DEFAULT 0`                             | Exact recorded seconds (`>= 0`)                                               |
| `created_at`              | `TIMESTAMPTZ`      | `NOT NULL, DEFAULT now()`                         |                                                                               |
| `updated_at`              | `TIMESTAMPTZ`      | `NOT NULL`                                        |                                                                               |

#### `time_sessions`

| Column                                                                                             | Type          | Constraints                               | Notes                                                                                           |
| :------------------------------------------------------------------------------------------------- | :------------ | :---------------------------------------- | :---------------------------------------------------------------------------------------------- |
| `id`                                                                                               | `UUID`        | `PK`                                      |                                                                                                 |
| `work_log_id`                                                                                      | `UUID`        | `FK -> work_logs.id (CASCADE), NOT NULL`  | Multiple sessions per work log                                                                  |
| `employee_id`                                                                                      | `UUID`        | `FK -> employees.id (RESTRICT), NOT NULL` | Denormalized for partial unique constraint                                                      |
| `started_at`                                                                                       | `TIMESTAMPTZ` | `NOT NULL`                                | Server UTC `NOW()`                                                                              |
| `ended_at`                                                                                         | `TIMESTAMPTZ` | `NULL`                                    | Null = timer actively running                                                                   |
| `duration_seconds`                                                                                 | `INT`         | `NULL`                                    | Computed on stop (`EXTRACT(EPOCH FROM ended_at - started_at)`); `CHECK (duration_seconds >= 0)` |
| `source`                                                                                           | `VARCHAR(20)` | `NOT NULL, DEFAULT 'TIMER'`               | `TIMER`, `MANUAL`, `CORRECTION`                                                                 |
| `created_at`                                                                                       | `TIMESTAMPTZ` | `NOT NULL, DEFAULT now()`                 |                                                                                                 |
| **Partial Unique Index:** `uq_one_running_timer_per_emp` on `(employee_id) WHERE ended_at IS NULL` |               |                                           | **Guarantees max 1 running timer per employee**                                                 |

---

### 2.7 Office Attendance

#### `attendance_records`

| Column                                       | Type               | Constraints                               | Notes                                                              |
| :------------------------------------------- | :----------------- | :---------------------------------------- | :----------------------------------------------------------------- |
| `id`                                         | `UUID`             | `PK`                                      |                                                                    |
| `employee_id`                                | `UUID`             | `FK -> employees.id (RESTRICT), NOT NULL` |                                                                    |
| `attendance_date`                            | `DATE`             | `NOT NULL`                                | Business date in `Asia/Kolkata`                                    |
| `status`                                     | `AttendanceStatus` | `NOT NULL`                                | `CHECKED_IN`, `ON_BREAK`, `CHECKED_OUT`, `INCOMPLETE`, `CORRECTED` |
| `is_incomplete`                              | `BOOLEAN`          | `NOT NULL, DEFAULT false`                 | True if missing checkout past day boundary                         |
| `total_office_seconds`                       | `INT`              | `NOT NULL, DEFAULT 0`                     | `Check-out - Check-in`                                             |
| `total_break_seconds`                        | `INT`              | `NOT NULL, DEFAULT 0`                     | Sum of completed breaks                                            |
| `net_office_seconds`                         | `INT`              | `NOT NULL, DEFAULT 0`                     | `total_office_seconds - total_break_seconds`                       |
| `created_at`                                 | `TIMESTAMPTZ`      | `NOT NULL, DEFAULT now()`                 |                                                                    |
| `updated_at`                                 | `TIMESTAMPTZ`      | `NOT NULL`                                |                                                                    |
| **Unique:** `(employee_id, attendance_date)` |                    |                                           |                                                                    |

#### `attendance_sessions`

| Column                   | Type          | Constraints                                       | Notes                                                          |
| :----------------------- | :------------ | :------------------------------------------------ | :------------------------------------------------------------- |
| `id`                     | `UUID`        | `PK`                                              |                                                                |
| `attendance_record_id`   | `UUID`        | `FK -> attendance_records.id (CASCADE), NOT NULL` |                                                                |
| `original_check_in_at`   | `TIMESTAMPTZ` | `NOT NULL`                                        | Immutable original punch                                       |
| `original_check_out_at`  | `TIMESTAMPTZ` | `NULL`                                            | Immutable original punch; **never auto-invented**              |
| `effective_check_in_at`  | `TIMESTAMPTZ` | `NOT NULL`                                        | Initially equals original; updated only by approved correction |
| `effective_check_out_at` | `TIMESTAMPTZ` | `NULL`                                            | Initially equals original; updated only by approved correction |
| `is_corrected`           | `BOOLEAN`     | `NOT NULL, DEFAULT false`                         |                                                                |
| `created_at`             | `TIMESTAMPTZ` | `NOT NULL, DEFAULT now()`                         |                                                                |

#### `break_sessions`

| Column                                                                                                                  | Type          | Constraints                                        | Notes                                   |
| :---------------------------------------------------------------------------------------------------------------------- | :------------ | :------------------------------------------------- | :-------------------------------------- |
| `id`                                                                                                                    | `UUID`        | `PK`                                               |                                         |
| `attendance_session_id`                                                                                                 | `UUID`        | `FK -> attendance_sessions.id (CASCADE), NOT NULL` | Multiple breaks allowed                 |
| `original_started_at`                                                                                                   | `TIMESTAMPTZ` | `NOT NULL`                                         |                                         |
| `original_ended_at`                                                                                                     | `TIMESTAMPTZ` | `NULL`                                             |                                         |
| `effective_started_at`                                                                                                  | `TIMESTAMPTZ` | `NOT NULL`                                         |                                         |
| `effective_ended_at`                                                                                                    | `TIMESTAMPTZ` | `NULL`                                             |                                         |
| `duration_seconds`                                                                                                      | `INT`         | `NULL`                                             | Computed when ended                     |
| `is_corrected`                                                                                                          | `BOOLEAN`     | `NOT NULL, DEFAULT false`                          |                                         |
| **Partial Unique Index:** `uq_one_open_break_per_session` on `(attendance_session_id) WHERE effective_ended_at IS NULL` |               |                                                    | Prevents two simultaneous active breaks |

---

### 2.8 Leave & Holiday Management

#### `leave_types`

| Column      | Type          | Constraints              | Notes                                                    |
| :---------- | :------------ | :----------------------- | :------------------------------------------------------- |
| `id`        | `UUID`        | `PK`                     |                                                          |
| `code`      | `VARCHAR(30)` | `UNIQUE, NOT NULL`       | `CASUAL`, `SICK`, `PAID`, `UNPAID`, `EMERGENCY`, `OTHER` |
| `name`      | `VARCHAR(80)` | `NOT NULL`               |                                                          |
| `is_active` | `BOOLEAN`     | `NOT NULL, DEFAULT true` |                                                          |

#### `leave_requests`

| Column                | Type                 | Constraints                                 | Notes                                                                                       |
| :-------------------- | :------------------- | :------------------------------------------ | :------------------------------------------------------------------------------------------ |
| `id`                  | `UUID`               | `PK`                                        |                                                                                             |
| `employee_id`         | `UUID`               | `FK -> employees.id (RESTRICT), NOT NULL`   |                                                                                             |
| `leave_type_id`       | `UUID`               | `FK -> leave_types.id (RESTRICT), NOT NULL` |                                                                                             |
| `start_date`          | `DATE`               | `NOT NULL`                                  |                                                                                             |
| `end_date`            | `DATE`               | `NOT NULL`                                  | `CHECK (end_date >= start_date)`                                                            |
| `duration_type`       | `LeaveDurationType`  | `NOT NULL, DEFAULT 'FULL_DAY'`              | `FULL_DAY`, `HALF_DAY_FIRST`, `HALF_DAY_SECOND` (half-day requires `start_date = end_date`) |
| `total_days`          | `DECIMAL(4,1)`       | `NOT NULL`                                  | `0.5` for half day; calendar span/working days indicator                                    |
| `reason`              | `TEXT`               | `NOT NULL`                                  |                                                                                             |
| `status`              | `LeaveRequestStatus` | `NOT NULL, DEFAULT 'PENDING'`               | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLATION_REQUESTED`, `CANCELLED`                    |
| `rejection_comment`   | `TEXT`               | `NULL`                                      | Mandatory if rejected                                                                       |
| `cancellation_reason` | `TEXT`               | `NULL`                                      |                                                                                             |
| `created_at`          | `TIMESTAMPTZ`        | `NOT NULL, DEFAULT now()`                   |                                                                                             |
| `updated_at`          | `TIMESTAMPTZ`        | `NOT NULL`                                  |                                                                                             |

#### `holidays`

| Column         | Type           | Constraints               | Notes                        |
| :------------- | :------------- | :------------------------ | :--------------------------- |
| `id`           | `UUID`         | `PK`                      |                              |
| `holiday_date` | `DATE`         | `UNIQUE, NOT NULL`        | `Asia/Kolkata` date          |
| `name`         | `VARCHAR(150)` | `NOT NULL`                |                              |
| `is_optional`  | `BOOLEAN`      | `NOT NULL, DEFAULT false` |                              |
| `year`         | `INT`          | `NOT NULL`                | Indexed for calendar queries |

---

### 2.9 Centralized Approval & Correction Workflows

#### `correction_requests`

| Column                    | Type             | Constraints                                       | Notes                                           |
| :------------------------ | :--------------- | :------------------------------------------------ | :---------------------------------------------- |
| `id`                      | `UUID`           | `PK`                                              |                                                 |
| `correction_type`         | `CorrectionType` | `NOT NULL`                                        | `ATTENDANCE_CORRECTION`, `TIMESHEET_CORRECTION` |
| `employee_id`             | `UUID`           | `FK -> employees.id (RESTRICT), NOT NULL`         | Subject employee                                |
| `requested_by_id`         | `UUID`           | `FK -> employees.id (RESTRICT), NOT NULL`         | Employee or HR initiating correction            |
| `attendance_record_id`    | `UUID`           | `FK -> attendance_records.id (RESTRICT), NULL`    | Set for attendance corrections                  |
| `timesheet_submission_id` | `UUID`           | `FK -> timesheet_submissions.id (RESTRICT), NULL` | Set for timesheet corrections                   |
| `work_log_id`             | `UUID`           | `FK -> work_logs.id (RESTRICT), NULL`             | Specific log if applicable                      |
| `original_payload`        | `JSONB`          | `NOT NULL`                                        | Immutable snapshot before change                |
| `proposed_payload`        | `JSONB`          | `NOT NULL`                                        | Proposed corrected timestamps/values            |
| `reason`                  | `TEXT`           | `NOT NULL`                                        | Mandatory reason                                |
| `status`                  | `ApprovalStatus` | `NOT NULL, DEFAULT 'PENDING'`                     | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`  |
| `created_at`              | `TIMESTAMPTZ`    | `NOT NULL, DEFAULT now()`                         |                                                 |
| `updated_at`              | `TIMESTAMPTZ`    | `NOT NULL`                                        |                                                 |

#### `approvals`

| Column                    | Type                 | Constraints                                      | Notes                                                                                |
| :------------------------ | :------------------- | :----------------------------------------------- | :----------------------------------------------------------------------------------- |
| `id`                      | `UUID`               | `PK`                                             |                                                                                      |
| `entity_type`             | `ApprovalEntityType` | `NOT NULL`                                       | `WEEKLY_TIMESHEET`, `LEAVE_REQUEST`, `ATTENDANCE_CORRECTION`, `TIMESHEET_CORRECTION` |
| `timesheet_submission_id` | `UUID`               | `FK -> timesheet_submissions.id (CASCADE), NULL` | Typed FKs ensure referential integrity                                               |
| `leave_request_id`        | `UUID`               | `FK -> leave_requests.id (CASCADE), NULL`        |                                                                                      |
| `correction_request_id`   | `UUID`               | `FK -> correction_requests.id (CASCADE), NULL`   |                                                                                      |
| `requester_employee_id`   | `UUID`               | `FK -> employees.id (RESTRICT), NOT NULL`        |                                                                                      |
| `assigned_approver_id`    | `UUID`               | `FK -> employees.id (RESTRICT), NOT NULL`        | Computed by routing engine; `CHECK (requester_employee_id <> assigned_approver_id)`  |
| `decided_by_id`           | `UUID`               | `FK -> employees.id (RESTRICT), NULL`            | `CHECK (decided_by_id IS NULL OR requester_employee_id <> decided_by_id)`            |
| `decision`                | `ApprovalStatus`     | `NOT NULL, DEFAULT 'PENDING'`                    | `PENDING`, `APPROVED`, `REJECTED`, `SUPERSEDED`                                      |
| `comment`                 | `TEXT`               | `NULL`                                           | Mandatory on rejection                                                               |
| `decided_at`              | `TIMESTAMPTZ`        | `NULL`                                           |                                                                                      |
| `created_at`              | `TIMESTAMPTZ`        | `NOT NULL, DEFAULT now()`                        |                                                                                      |

_Design Note:_ Using explicit nullable typed foreign keys on `approvals` (rather than an unconstrained polymorphic `entity_id` UUID) allows PostgreSQL to enforce full foreign-key referential integrity while presenting a single unified approvals table.

---

### 2.10 Finance Foundation

#### `billing_configurations`

| Column                 | Type            | Constraints                                 | Notes                                                         |
| :--------------------- | :-------------- | :------------------------------------------ | :------------------------------------------------------------ |
| `id`                   | `UUID`          | `PK`                                        |                                                               |
| `project_id`           | `UUID`          | `UNIQUE, FK -> projects.id (CASCADE), NULL` | Null = org default template                                   |
| `billing_model`        | `BillingModel`  | `NOT NULL, DEFAULT 'UNDECIDED'`             | `UNDECIDED`, `FIXED_PRICE`, `HOURLY`, `RETAINER`, `MILESTONE` |
| `currency`             | `CHAR(3)`       | `NOT NULL, DEFAULT 'INR'`                   |                                                               |
| `default_hourly_rate`  | `DECIMAL(12,2)` | `NULL`                                      |                                                               |
| `fixed_contract_value` | `DECIMAL(14,2)` | `NULL`                                      |                                                               |
| `tax_config`           | `JSONB`         | `NULL`                                      | Deferred tax metadata                                         |
| `notes`                | `TEXT`          | `NULL`                                      |                                                               |
| `updated_at`           | `TIMESTAMPTZ`   | `NOT NULL`                                  |                                                               |

#### `project_budgets`

| Column                | Type            | Constraints                                     | Notes |
| :-------------------- | :-------------- | :---------------------------------------------- | :---- |
| `id`                  | `UUID`          | `PK`                                            |       |
| `project_id`          | `UUID`          | `UNIQUE, FK -> projects.id (CASCADE), NOT NULL` |       |
| `budgeted_hours`      | `DECIMAL(10,2)` | `NULL`                                          |       |
| `budgeted_amount`     | `DECIMAL(14,2)` | `NULL`                                          |       |
| `currency`            | `CHAR(3)`       | `NOT NULL, DEFAULT 'INR'`                       |       |
| `alert_threshold_pct` | `INT`           | `NOT NULL, DEFAULT 80`                          |       |
| `updated_at`          | `TIMESTAMPTZ`   | `NOT NULL`                                      |       |

#### `expenses`

| Column                | Type            | Constraints                               | Notes                                                             |
| :-------------------- | :-------------- | :---------------------------------------- | :---------------------------------------------------------------- |
| `id`                  | `UUID`          | `PK`                                      |                                                                   |
| `project_id`          | `UUID`          | `FK -> projects.id (SET NULL), NULL`      | Null = general overhead                                           |
| `incurred_by_id`      | `UUID`          | `FK -> employees.id (RESTRICT), NOT NULL` |                                                                   |
| `category`            | `VARCHAR(60)`   | `NOT NULL`                                | `SOFTWARE`, `CLOUD`, `TRAVEL`, `EQUIPMENT`, `CONTRACTOR`, `OTHER` |
| `description`         | `TEXT`          | `NOT NULL`                                |                                                                   |
| `amount`              | `DECIMAL(14,2)` | `NOT NULL`                                | `CHECK (amount > 0)`                                              |
| `currency`            | `CHAR(3)`       | `NOT NULL, DEFAULT 'INR'`                 |                                                                   |
| `expense_date`        | `DATE`          | `NOT NULL`                                |                                                                   |
| `receipt_storage_key` | `TEXT`          | `NULL`                                    |                                                                   |
| `is_billable`         | `BOOLEAN`       | `NOT NULL, DEFAULT false`                 |                                                                   |
| `status`              | `ExpenseStatus` | `NOT NULL, DEFAULT 'RECORDED'`            | `RECORDED`, `APPROVED`, `REIMBURSED`, `REJECTED`                  |
| `created_at`          | `TIMESTAMPTZ`   | `NOT NULL, DEFAULT now()`                 |                                                                   |

#### `quotations`

| Column             | Type            | Constraints                             | Notes                                              |
| :----------------- | :-------------- | :-------------------------------------- | :------------------------------------------------- |
| `id`               | `UUID`          | `PK`                                    |                                                    |
| `quotation_number` | `VARCHAR(50)`   | `UNIQUE, NOT NULL`                      |                                                    |
| `client_id`        | `UUID`          | `FK -> clients.id (RESTRICT), NOT NULL` |                                                    |
| `lead_id`          | `UUID`          | `FK -> leads.id (SET NULL), NULL`       |                                                    |
| `project_id`       | `UUID`          | `FK -> projects.id (SET NULL), NULL`    |                                                    |
| `title`            | `VARCHAR(200)`  | `NOT NULL`                              |                                                    |
| `currency`         | `CHAR(3)`       | `NOT NULL, DEFAULT 'INR'`               |                                                    |
| `total_amount`     | `DECIMAL(14,2)` | `NOT NULL`                              |                                                    |
| `line_items`       | `JSONB`         | `NOT NULL, DEFAULT '[]'`                | Foundation structure                               |
| `status`           | `VARCHAR(30)`   | `NOT NULL, DEFAULT 'DRAFT'`             | `DRAFT`, `SENT`, `ACCEPTED`, `DECLINED`, `EXPIRED` |
| `valid_until`      | `DATE`          | `NULL`                                  |                                                    |
| `created_at`       | `TIMESTAMPTZ`   | `NOT NULL, DEFAULT now()`               |                                                    |

#### `invoices`

| Column            | Type            | Constraints                             | Notes                                               |
| :---------------- | :-------------- | :-------------------------------------- | :-------------------------------------------------- |
| `id`              | `UUID`          | `PK`                                    |                                                     |
| `invoice_number`  | `VARCHAR(50)`   | `UNIQUE, NOT NULL`                      |                                                     |
| `client_id`       | `UUID`          | `FK -> clients.id (RESTRICT), NOT NULL` |                                                     |
| `project_id`      | `UUID`          | `FK -> projects.id (SET NULL), NULL`    |                                                     |
| `quotation_id`    | `UUID`          | `FK -> quotations.id (SET NULL), NULL`  |                                                     |
| `issue_date`      | `DATE`          | `NULL`                                  |                                                     |
| `due_date`        | `DATE`          | `NULL`                                  |                                                     |
| `currency`        | `CHAR(3)`       | `NOT NULL, DEFAULT 'INR'`               |                                                     |
| `subtotal_amount` | `DECIMAL(14,2)` | `NOT NULL, DEFAULT 0`                   |                                                     |
| `tax_amount`      | `DECIMAL(14,2)` | `NOT NULL, DEFAULT 0`                   |                                                     |
| `total_amount`    | `DECIMAL(14,2)` | `NOT NULL, DEFAULT 0`                   |                                                     |
| `line_items`      | `JSONB`         | `NOT NULL, DEFAULT '[]'`                |                                                     |
| `status`          | `InvoiceStatus` | `NOT NULL, DEFAULT 'DRAFT'`             | `DRAFT`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `VOID` |
| `created_at`      | `TIMESTAMPTZ`   | `NOT NULL, DEFAULT now()`               |                                                     |

#### `payments`

| Column             | Type            | Constraints                              | Notes                                   |
| :----------------- | :-------------- | :--------------------------------------- | :-------------------------------------- |
| `id`               | `UUID`          | `PK`                                     |                                         |
| `invoice_id`       | `UUID`          | `FK -> invoices.id (RESTRICT), NOT NULL` |                                         |
| `amount`           | `DECIMAL(14,2)` | `NOT NULL`                               | `CHECK (amount > 0)`                    |
| `currency`         | `CHAR(3)`       | `NOT NULL, DEFAULT 'INR'`                |                                         |
| `payment_date`     | `DATE`          | `NOT NULL`                               |                                         |
| `payment_method`   | `VARCHAR(50)`   | `NULL`                                   | `BANK_TRANSFER`, `UPI`, `CARD`, `OTHER` |
| `reference_number` | `VARCHAR(100)`  | `NULL`                                   |                                         |
| `notes`            | `TEXT`          | `NULL`                                   |                                         |
| `created_at`       | `TIMESTAMPTZ`   | `NOT NULL, DEFAULT now()`                |                                         |

---

### 2.11 System, Notifications & Audit

#### `notifications`

| Column              | Type           | Constraints                          | Notes                                                        |
| :------------------ | :------------- | :----------------------------------- | :----------------------------------------------------------- |
| `id`                | `UUID`         | `PK`                                 |                                                              |
| `recipient_user_id` | `UUID`         | `FK -> users.id (CASCADE), NOT NULL` |                                                              |
| `type`              | `VARCHAR(60)`  | `NOT NULL`                           | `TASK_ASSIGNED`, `APPROVAL_REQUIRED`, `LEAVE_DECISION`, etc. |
| `title`             | `VARCHAR(200)` | `NOT NULL`                           |                                                              |
| `message`           | `TEXT`         | `NOT NULL`                           |                                                              |
| `link_path`         | `VARCHAR(255)` | `NULL`                               | Deep-link route in SPA                                       |
| `is_read`           | `BOOLEAN`      | `NOT NULL, DEFAULT false`            |                                                              |
| `read_at`           | `TIMESTAMPTZ`  | `NULL`                               |                                                              |
| `created_at`        | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`            |                                                              |

#### `audit_logs`

| Column          | Type           | Constraints                       | Notes                                                             |
| :-------------- | :------------- | :-------------------------------- | :---------------------------------------------------------------- |
| `id`            | `UUID`         | `PK`                              |                                                                   |
| `actor_user_id` | `UUID`         | `FK -> users.id (SET NULL), NULL` | Null for system jobs                                              |
| `action`        | `VARCHAR(100)` | `NOT NULL`                        | e.g., `AUTH_LOGIN_SUCCESS`, `ROLE_ASSIGNED`, `TIMESHEET_APPROVED` |
| `entity_type`   | `VARCHAR(80)`  | `NOT NULL`                        |                                                                   |
| `entity_id`     | `UUID`         | `NULL`                            |                                                                   |
| `before_state`  | `JSONB`        | `NULL`                            | Redacted sensitive fields                                         |
| `after_state`   | `JSONB`        | `NULL`                            | Redacted sensitive fields                                         |
| `ip_address`    | `VARCHAR(45)`  | `NULL`                            |                                                                   |
| `user_agent`    | `TEXT`         | `NULL`                            |                                                                   |
| `created_at`    | `TIMESTAMPTZ`  | `NOT NULL, DEFAULT now()`         | Append-only                                                       |

#### `company_settings`

| Column          | Type           | Constraints                       | Notes                                                    |
| :-------------- | :------------- | :-------------------------------- | :------------------------------------------------------- |
| `id`            | `UUID`         | `PK`                              |                                                          |
| `key`           | `VARCHAR(100)` | `UNIQUE, NOT NULL`                | e.g., `timezone`, `timesheet_week_start`, `company_name` |
| `value`         | `JSONB`        | `NOT NULL`                        | Typed JSON setting                                       |
| `description`   | `TEXT`         | `NULL`                            |                                                          |
| `updated_by_id` | `UUID`         | `FK -> users.id (SET NULL), NULL` |                                                          |
| `updated_at`    | `TIMESTAMPTZ`  | `NOT NULL`                        |                                                          |

---

## 3. Indexing Strategy

| Table                | Index                                                                              | Purpose                                                |
| :------------------- | :--------------------------------------------------------------------------------- | :----------------------------------------------------- |
| `sessions`           | `(user_id, revoked_at, expires_at)`                                                | Fast active session lookup & user-wide revocation      |
| `employees`          | `(department_id)`, `(reporting_manager_id)`, `(employment_status)`                 | Directory filtering & manager hierarchy queries        |
| `tasks`              | `(project_id, status, board_position)`, `(due_date)`                               | Kanban rendering & overdue task alerts                 |
| `task_assignments`   | `(employee_id, task_id)`                                                           | "My Tasks" query                                       |
| `work_logs`          | `(employee_id, work_date)`, `(project_id, work_date)`, `(timesheet_submission_id)` | Weekly timesheet aggregation & project hours reporting |
| `time_sessions`      | `UNIQUE (employee_id) WHERE ended_at IS NULL`                                      | Prevents concurrent running timers at DB level         |
| `attendance_records` | `UNIQUE (employee_id, attendance_date)`, `(attendance_date, is_incomplete)`        | Daily attendance lookups & HR incomplete dashboard     |
| `approvals`          | `(assigned_approver_id, decision)`, `(entity_type, decision)`                      | Approver inbox queries                                 |
| `notifications`      | `(recipient_user_id, is_read, created_at DESC)`                                    | Unread notification badge & feed                       |
| `audit_logs`         | `(entity_type, entity_id)`, `(actor_user_id, created_at DESC)`                     | Security & compliance audit trails                     |

---

## 4. Historical Data & Immutability Strategy

1. **No Destructive Deletes:** Employees, Clients, Projects, WorkLogs, AttendanceRecords, and LeaveRequests are never physically deleted once created in operational flows. Cancellation/archival uses status enums (`CANCELLED`, `ARCHIVED`, `TERMINATED`).
2. **Attendance Timestamp Preservation:** `attendance_sessions` stores immutable `original_check_in_at` / `original_check_out_at` alongside `effective_check_in_at` / `effective_check_out_at`. Every correction links to a `correction_requests` row holding full `original_payload` and `proposed_payload` JSON snapshots.
3. **Locked Timesheets:** Once a `timesheet_submission` reaches `APPROVED`/`LOCKED`, mutations to linked `work_logs` and `time_sessions` are rejected by the service layer unless executed via an approved `TIMESHEET_CORRECTION` transaction.
4. **Append-Only Logs:** `audit_logs` and `task_status_history` have no `UPDATE` or `DELETE` endpoints exposed in the API.
