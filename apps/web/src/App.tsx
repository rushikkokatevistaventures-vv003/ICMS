import { PERMISSIONS } from '@icms/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { AdminUsersPage } from '@/features/admin/pages/AdminUsersPage';
import { AuthProvider, ProtectedRoute } from '@/features/auth/AuthContext';
import { ForgotPasswordPage } from '@/features/auth/pages/ForgotPasswordPage';
import { LoginPage } from '@/features/auth/pages/LoginPage';
import { MfaChallengePage } from '@/features/auth/pages/MfaChallengePage';
import { ResetPasswordPage } from '@/features/auth/pages/ResetPasswordPage';
import { SecuritySettingsPage } from '@/features/auth/pages/SecuritySettingsPage';
import { ClientDetailPage } from '@/features/crm/pages/ClientDetailPage';
import { CrmPage } from '@/features/crm/pages/CrmPage';
import { DepartmentsPage } from '@/features/organization/pages/DepartmentsPage';
import { EmployeeDetailPage } from '@/features/organization/pages/EmployeeDetailPage';
import { EmployeesPage } from '@/features/organization/pages/EmployeesPage';
import { FinancePage } from '@/features/finance/pages/FinancePage';
import { ProjectDetailPage } from '@/features/projects/pages/ProjectDetailPage';
import { ProjectsPage } from '@/features/projects/pages/ProjectsPage';
import { queryClient } from '@/lib/query-client';
import { NotificationsPage } from '@/features/notifications/NotificationsPage';
import { DashboardPage } from '@/features/reports/pages/DashboardPage';
import { ReportsPage } from '@/features/reports/pages/ReportsPage';
import { TaskDetailPage } from '@/features/tasks/pages/TaskDetailPage';
import { TasksPage } from '@/features/tasks/pages/TasksPage';
import { ApprovalsPage } from '@/features/time/pages/ApprovalsPage';
import { AttendancePage } from '@/features/time/pages/AttendancePage';
import { LeavePage } from '@/features/time/pages/LeavePage';
import { TeamTimesheetsPage } from '@/features/time/pages/TeamTimesheetsPage';
import { TimesheetPage } from '@/features/time/pages/TimesheetPage';

function ComingSoonSection({ title }: { title: string }) {
  return (
    <div className="rounded-lg border bg-card p-6">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Scheduled for upcoming Stage 2 implementation phase.
      </p>
    </div>
  );
}

export function AppRoutes() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/mfa" element={<MfaChallengePage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        <Route
          path="/*"
          element={
            <ProtectedRoute>
              <AppShell>
                <Routes>
                  <Route path="/" element={<DashboardPage />} />
                  <Route path="/security" element={<SecuritySettingsPage />} />
                  <Route
                    path="/organization"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.EMPLOYEES_READ_DIRECTORY}>
                        <EmployeesPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/organization/employees/:id"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.EMPLOYEES_READ_DIRECTORY}>
                        <EmployeeDetailPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/organization/departments"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.ORG_READ}>
                        <DepartmentsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/admin/users"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.USERS_READ}>
                        <AdminUsersPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/crm"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.CRM_READ}>
                        <CrmPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/crm/clients/:id"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.CRM_READ}>
                        <ClientDetailPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/projects"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.PROJECTS_READ}>
                        <ProjectsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/projects/:id"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.PROJECTS_READ}>
                        <ProjectDetailPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/tasks"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.TASKS_READ}>
                        <TasksPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/tasks/:id"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.TASKS_READ}>
                        <TaskDetailPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/notifications" element={<NotificationsPage />} />
                  <Route
                    path="/time"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.WORKLOGS_OWN}>
                        <TimesheetPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/time/team"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.TIMESHEETS_APPROVE}>
                        <TeamTimesheetsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/time/attendance"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.ATTENDANCE_OWN}>
                        <AttendancePage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/time/leave"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.LEAVE_OWN}>
                        <LeavePage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/time/approvals"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.APPROVALS_ACT}>
                        <ApprovalsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/finance"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.FINANCE_READ}>
                        <FinancePage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/reports"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.REPORTS_READ_WORK}>
                        <ReportsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/settings" element={<ComingSoonSection title="Settings" />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </AppShell>
            </ProtectedRoute>
          }
        />
      </Routes>
    </AuthProvider>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
