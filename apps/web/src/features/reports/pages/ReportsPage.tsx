import { PERMISSIONS, formatExactDuration } from '@icms/shared';
import { useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { reportsApi } from '../reports.api';

export function ReportsPage() {
  const { hasPermission } = useAuth();
  const canAttendance = hasPermission(PERMISSIONS.REPORTS_READ_ATTENDANCE);
  const canLeave = hasPermission(PERMISSIONS.REPORTS_READ_LEAVE);
  const canProjects = hasPermission(PERMISSIONS.REPORTS_READ_PROJECTS);
  const canExport = hasPermission(PERMISSIONS.REPORTS_EXPORT);

  const [tab, setTab] = React.useState<'work' | 'projects' | 'attendance' | 'leave'>('work');
  const [period, setPeriod] = React.useState<'weekly' | 'monthly' | 'custom'>('weekly');
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');

  const filterParams =
    period === 'custom' && from && to ? { period: 'custom', from, to } : { period };

  const workQuery = useQuery({
    queryKey: ['reports', 'work', filterParams],
    queryFn: () => reportsApi.getWorkSummary(filterParams),
    enabled: tab === 'work',
  });

  const projectsQuery = useQuery({
    queryKey: ['reports', 'projects-vs-actual'],
    queryFn: () => reportsApi.getProjectsVsActual(),
    enabled: tab === 'projects' && canProjects,
  });

  const attendanceQuery = useQuery({
    queryKey: ['reports', 'attendance', filterParams],
    queryFn: () => reportsApi.getAttendanceReport(filterParams),
    enabled: tab === 'attendance' && canAttendance,
  });

  const leaveQuery = useQuery({
    queryKey: ['reports', 'leave', filterParams],
    queryFn: () => reportsApi.getLeaveReport(filterParams),
    enabled: tab === 'leave' && canLeave,
  });

  const exportTypeMap = {
    work: 'work-summary',
    projects: 'projects-vs-actual',
    attendance: 'attendance',
    leave: 'leave',
  } as const;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reports & Analytics</h1>
          <p className="text-sm text-muted-foreground">
            Operational summaries across hours, projects, attendance, and leave (IST boundaries).
          </p>
        </div>

        {canExport && (
          <a
            href={reportsApi.getExportUrl(exportTypeMap[tab], filterParams)}
            className="inline-flex h-9 items-center rounded-md border bg-card px-3 text-sm font-medium hover:bg-accent"
          >
            Export CSV
          </a>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            variant={tab === 'work' ? 'default' : 'outline'}
            onClick={() => setTab('work')}
          >
            Work & Hours
          </Button>
          {canProjects && (
            <Button
              size="sm"
              variant={tab === 'projects' ? 'default' : 'outline'}
              onClick={() => setTab('projects')}
            >
              Projects Est vs Actual
            </Button>
          )}
          {canAttendance && (
            <Button
              size="sm"
              variant={tab === 'attendance' ? 'default' : 'outline'}
              onClick={() => setTab('attendance')}
            >
              Attendance
            </Button>
          )}
          {canLeave && (
            <Button
              size="sm"
              variant={tab === 'leave' ? 'default' : 'outline'}
              onClick={() => setTab('leave')}
            >
              Leave
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            className="w-36"
            value={period}
            onChange={(e) => setPeriod(e.target.value as 'weekly' | 'monthly' | 'custom')}
          >
            <option value="weekly">This Week</option>
            <option value="monthly">This Month</option>
            <option value="custom">Custom Range</option>
          </Select>
          {period === 'custom' && (
            <>
              <Input
                type="date"
                className="w-40"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              <Input
                type="date"
                className="w-40"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </>
          )}
        </div>
      </div>

      {tab === 'work' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>
                By Employee ({workQuery.data?.data.from ?? ''} – {workQuery.data?.data.to ?? ''})
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="divide-y text-sm">
                {workQuery.data?.data.byEmployee.map((e) => (
                  <div key={e.employeeId} className="flex justify-between py-2">
                    <span>
                      {e.fullName} ({e.employeeCode})
                    </span>
                    <span className="font-mono text-xs">
                      {formatExactDuration(e.totalSeconds)} (Bill:{' '}
                      {formatExactDuration(e.billableSeconds)})
                    </span>
                  </div>
                ))}
                {(workQuery.data?.data.byEmployee.length ?? 0) === 0 && (
                  <p className="py-4 text-xs text-muted-foreground">No logged hours in range.</p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>By Project & Client</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div>
                <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                  Projects
                </div>
                {workQuery.data?.data.byProject.map((p) => (
                  <div key={p.projectId} className="flex justify-between py-1">
                    <span>
                      {p.projectCode} • {p.name}
                    </span>
                    <span className="font-mono text-xs">{formatExactDuration(p.totalSeconds)}</span>
                  </div>
                ))}
              </div>
              <div className="border-t pt-3">
                <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                  Clients
                </div>
                {workQuery.data?.data.byClient.map((c) => (
                  <div key={c.clientId} className="flex justify-between py-1">
                    <span>{c.clientName}</span>
                    <span className="font-mono text-xs">{formatExactDuration(c.totalSeconds)}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'projects' && canProjects && (
        <Card>
          <CardHeader>
            <CardTitle>Estimated vs Actual Hours & Task Completion</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4">Project</th>
                    <th className="py-2 pr-4">Client</th>
                    <th className="py-2 pr-4">Est / Actual</th>
                    <th className="py-2 pr-4">Tasks Done</th>
                    <th className="py-2 pr-4">Team</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {projectsQuery.data?.data.projects.map((p) => (
                    <tr key={p.projectId}>
                      <td className="py-2 pr-4 font-medium">
                        {p.projectCode} • {p.name}
                      </td>
                      <td className="py-2 pr-4">{p.clientName}</td>
                      <td className="py-2 pr-4 font-mono text-xs">
                        {p.estimatedHours ?? '—'}h / {p.actualHours}h
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs">
                        {p.doneTasks}/{p.totalTasks} ({p.completionPercent}%)
                      </td>
                      <td className="py-2 pr-4 text-xs">{p.activeMembers} members</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {tab === 'attendance' && canAttendance && (
        <Card>
          <CardHeader>
            <CardTitle>Attendance Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4">Employee</th>
                  <th className="py-2 pr-4">Days</th>
                  <th className="py-2 pr-4">Incomplete</th>
                  <th className="py-2 pr-4">Net Office</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {attendanceQuery.data?.data.employees.map((e) => (
                  <tr key={e.employeeId}>
                    <td className="py-2 pr-4">
                      {e.fullName} ({e.employeeCode})
                    </td>
                    <td className="py-2 pr-4 font-mono text-xs">{e.daysRecorded}</td>
                    <td className="py-2 pr-4">
                      <Badge variant={e.incompleteDays > 0 ? 'destructive' : 'outline'}>
                        {e.incompleteDays}
                      </Badge>
                    </td>
                    <td className="py-2 pr-4 font-mono text-xs">
                      {formatExactDuration(e.netOfficeSeconds)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {tab === 'leave' && canLeave && (
        <Card>
          <CardHeader>
            <CardTitle>Leave Summary by Category</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-3">
              {leaveQuery.data?.data.byCategory.map((c) => (
                <div key={c.code} className="rounded border px-3 py-2">
                  <div className="text-xs text-muted-foreground">{c.name}</div>
                  <div className="font-mono font-semibold">
                    {c.totalDays} days ({c.count} req)
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
