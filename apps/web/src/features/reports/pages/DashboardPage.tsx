import { formatExactDuration } from '@icms/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/features/auth/AuthContext';
import { reportsApi } from '../reports.api';

export function DashboardPage() {
  const { user } = useAuth();
  const summaryQuery = useQuery({
    queryKey: ['dashboard', 'summary'],
    queryFn: () => reportsApi.getDashboardSummary(),
  });

  const data = summaryQuery.data?.data;

  if (summaryQuery.isLoading) {
    return <div className="text-sm text-muted-foreground">Loading operational overview...</div>;
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Welcome, {user?.fullName ?? user?.email}
          </h1>
          <p className="text-sm text-muted-foreground">
            IST Date: {data?.istDate ?? '—'} • Week: {data?.weekRange.weekStartDate} to{' '}
            {data?.weekRange.weekEndDate}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {user?.roles.map((r) => (
            <Badge key={r} variant="outline">
              {r}
            </Badge>
          ))}
        </div>
      </div>

      {/* Employee Personal Overview */}
      {data?.employee && (
        <section className="space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            My Overview
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Today&apos;s Attendance</CardTitle>
                <Link to="/time/attendance" className="text-xs text-primary hover:underline">
                  Manage
                </Link>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <Badge variant="outline">
                  {data.employee.todayAttendance?.status ?? 'NOT CHECKED IN'}
                </Badge>
                <div className="pt-2 font-mono text-xs text-muted-foreground">
                  Net Office:{' '}
                  {formatExactDuration(data.employee.todayAttendance?.netOfficeSeconds ?? 0)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Running Timer</CardTitle>
                <Link to="/time" className="text-xs text-primary hover:underline">
                  Timesheet
                </Link>
              </CardHeader>
              <CardContent className="text-sm">
                {data.employee.activeTimer ? (
                  <div>
                    <Badge variant="success">● RUNNING</Badge>
                    <p className="mt-1 font-medium">
                      {data.employee.activeTimer.workLog.project.projectCode} —{' '}
                      {data.employee.activeTimer.workLog.description}
                    </p>
                  </div>
                ) : (
                  <span className="text-muted-foreground">No timer running</span>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Weekly Logged Hours</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <div className="font-mono text-xl font-semibold">
                  {formatExactDuration(data.employee.weeklySeconds)}
                </div>
                <div className="text-xs text-muted-foreground">
                  Pending/Draft Submissions: {data.employee.pendingSubmissions.length}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>My Assigned Tasks</CardTitle>
                <Link to="/tasks" className="text-xs text-primary hover:underline">
                  All Tasks
                </Link>
              </CardHeader>
              <CardContent>
                <div className="divide-y text-sm">
                  {data.employee.assignedTasks.map((t) => (
                    <div key={t.id} className="flex items-center justify-between py-2">
                      <Link to={`/tasks/${t.id}`} className="text-primary hover:underline">
                        {t.taskCode} • {t.title}
                      </Link>
                      <Badge variant="outline">{t.status}</Badge>
                    </div>
                  ))}
                  {data.employee.assignedTasks.length === 0 && (
                    <p className="py-4 text-xs text-muted-foreground">No active tasks assigned.</p>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Assigned Projects & Leaves</CardTitle>
                <Link to="/time/leave" className="text-xs text-primary hover:underline">
                  Leave
                </Link>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="divide-y">
                  {data.employee.assignedProjects.map((p) => (
                    <div key={p.id} className="flex items-center justify-between py-1.5">
                      <Link to={`/projects/${p.id}`} className="text-primary hover:underline">
                        {p.projectCode} • {p.name}
                      </Link>
                      <Badge variant="outline">{p.status}</Badge>
                    </div>
                  ))}
                  {data.employee.assignedProjects.length === 0 && (
                    <p className="py-2 text-xs text-muted-foreground">No active projects.</p>
                  )}
                </div>
                {data.employee.upcomingLeaves.length > 0 && (
                  <div className="border-t pt-2 text-xs text-muted-foreground">
                    Upcoming/Pending Leaves: {data.employee.upcomingLeaves.length}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </section>
      )}

      {/* Project Manager Overview */}
      {data?.projectManager && (
        <section className="space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            Project Delivery Overview
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>Managed Projects</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold">
                {data.projectManager.managedProjects.length}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Overdue / Blocked Tasks</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold">
                {data.projectManager.overdueTasks.length} /{' '}
                {data.projectManager.blockedTasks.length}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Pending Timesheet Reviews</CardTitle>
              </CardHeader>
              <CardContent className="flex items-center justify-between">
                <span className="font-mono text-2xl font-semibold">
                  {data.projectManager.pendingTimesheetApprovals}
                </span>
                <Link to="/time/approvals" className="text-xs text-primary hover:underline">
                  Open Inbox →
                </Link>
              </CardContent>
            </Card>
          </div>
        </section>
      )}

      {/* HR / Admin Overview */}
      {data?.hrAdmin && (
        <section className="space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            HR & Operations Overview
          </h2>
          <div className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardHeader>
                <CardTitle>Active Workforce</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold">
                {data.hrAdmin.totalEmployees}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Present / Absent</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold">
                {data.hrAdmin.presentCount} / {data.hrAdmin.absentCount}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Incomplete Attendance</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold text-rose-600">
                {data.hrAdmin.incompleteAttendanceCount}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Pending Leaves / Sheets</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold">
                {data.hrAdmin.pendingLeavesCount} / {data.hrAdmin.pendingTimesheetsCount}
              </CardContent>
            </Card>
          </div>
        </section>
      )}

      {/* Super Admin Overview */}
      {data?.superAdmin && (
        <section className="space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            System & Administration
          </h2>
          <div className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardHeader>
                <CardTitle>Active Users / MFA</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold">
                {data.superAdmin.activeUsers} / {data.superAdmin.mfaEnabledUsers}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Active Projects</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold">
                {data.superAdmin.activeProjects}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Database Health</CardTitle>
              </CardHeader>
              <CardContent>
                <Badge
                  variant={
                    data.superAdmin.systemHealth.database === 'up' ? 'success' : 'destructive'
                  }
                >
                  DB {data.superAdmin.systemHealth.database.toUpperCase()}
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Recent Audit Events</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold">
                {data.superAdmin.recentAudits.length}
              </CardContent>
            </Card>
          </div>
        </section>
      )}
    </div>
  );
}
