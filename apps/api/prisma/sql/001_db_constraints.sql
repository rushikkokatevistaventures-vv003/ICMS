-- PostgreSQL Partial Unique Indexes & CHECK Constraints
-- Applied alongside the initial Prisma migration so invariants are enforced at the DB level.

-- 1. Single actively running timer per employee
CREATE UNIQUE INDEX IF NOT EXISTS uq_one_running_timer_per_emp
  ON time_sessions (employee_id)
  WHERE ended_at IS NULL;

-- 2. Single open break per attendance session
CREATE UNIQUE INDEX IF NOT EXISTS uq_one_open_break_per_session
  ON break_sessions (attendance_session_id)
  WHERE effective_ended_at IS NULL;

-- 3. Single active project membership per (project, employee)
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_project_member
  ON project_members (project_id, employee_id)
  WHERE is_active = true;

-- 4. Self-referencing & approval invariants
ALTER TABLE employees
  ADD CONSTRAINT chk_employee_not_own_manager
  CHECK (reporting_manager_id IS NULL OR id <> reporting_manager_id);

ALTER TABLE tasks
  ADD CONSTRAINT chk_task_not_own_parent
  CHECK (parent_task_id IS NULL OR id <> parent_task_id);

ALTER TABLE task_dependencies
  ADD CONSTRAINT chk_task_dependency_not_self
  CHECK (task_id <> depends_on_task_id);

ALTER TABLE interactions
  ADD CONSTRAINT chk_interaction_target_present
  CHECK (client_id IS NOT NULL OR lead_id IS NOT NULL);

ALTER TABLE project_members
  ADD CONSTRAINT chk_allocation_percent_range
  CHECK (allocation_percent IS NULL OR (allocation_percent BETWEEN 1 AND 100));

ALTER TABLE timesheet_submissions
  ADD CONSTRAINT chk_timesheet_week_span
  CHECK (week_end_date = week_start_date + 6);

ALTER TABLE time_sessions
  ADD CONSTRAINT chk_time_session_non_negative
  CHECK (duration_seconds IS NULL OR duration_seconds >= 0);

ALTER TABLE work_logs
  ADD CONSTRAINT chk_work_log_non_negative
  CHECK (total_seconds >= 0);

ALTER TABLE leave_requests
  ADD CONSTRAINT chk_leave_date_order
  CHECK (end_date >= start_date);

ALTER TABLE approvals
  ADD CONSTRAINT chk_approval_no_self_assign
  CHECK (requester_employee_id <> assigned_approver_id);

ALTER TABLE approvals
  ADD CONSTRAINT chk_approval_no_self_decide
  CHECK (decided_by_id IS NULL OR requester_employee_id <> decided_by_id);

ALTER TABLE expenses
  ADD CONSTRAINT chk_expense_positive_amount
  CHECK (amount > 0);

ALTER TABLE payments
  ADD CONSTRAINT chk_payment_positive_amount
  CHECK (amount > 0);
