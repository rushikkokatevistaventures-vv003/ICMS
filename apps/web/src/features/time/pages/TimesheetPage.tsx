import { WorkLogStatus, formatExactDuration, getIstWeekRange, toIstDateString } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { projectsApi } from '@/features/projects/projects.api';
import { tasksApi } from '@/features/tasks/tasks.api';
import { ApiError } from '@/lib/api-client';
import { timeApi } from '../time.api';

export function TimesheetPage() {
  const queryClient = useQueryClient();
  const currentWeek = getIstWeekRange(new Date());
  const [weekStart, setWeekStart] = React.useState(currentWeek.weekStartDate);
  const [nowTick, setNowTick] = React.useState(() => Date.now());

  const [projectId, setProjectId] = React.useState('');
  const [taskId, setTaskId] = React.useState('');
  const [activityType, setActivityType] = React.useState('DEVELOPMENT');
  const [description, setDescription] = React.useState('');
  const [isBillable, setIsBillable] = React.useState(true);

  const [manualDate, setManualDate] = React.useState(() => toIstDateString(new Date()));
  const [manualMinutes, setManualMinutes] = React.useState('30');
  const [manualDesc, setManualDesc] = React.useState('');

  const timerQuery = useQuery({
    queryKey: ['timers', 'active'],
    queryFn: () => timeApi.getActiveTimer(),
  });

  const weeklyQuery = useQuery({
    queryKey: ['timesheets', 'weekly', weekStart],
    queryFn: () => timeApi.getWeeklyTimesheet(weekStart),
  });

  const projectsQuery = useQuery({
    queryKey: ['projects', 'timer-list'],
    queryFn: () => projectsApi.listProjects(),
  });

  const tasksQuery = useQuery({
    queryKey: ['tasks', 'timer-list', projectId],
    queryFn: () => tasksApi.listTasks({ projectId }),
    enabled: Boolean(projectId),
  });

  const activeSession = timerQuery.data?.data.activeSession ?? null;

  React.useEffect(() => {
    if (!activeSession) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeSession]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['timers', 'active'] });
    void queryClient.invalidateQueries({ queryKey: ['timesheets', 'weekly'] });
  };

  const startMutation = useMutation({
    mutationFn: () =>
      timeApi.startTimer({
        projectId,
        ...(taskId ? { taskId } : {}),
        activityType,
        description,
        isBillable,
      }),
    onSuccess: () => {
      setDescription('');
      refresh();
    },
  });

  const pauseMutation = useMutation({ mutationFn: () => timeApi.pauseTimer(), onSuccess: refresh });
  const stopMutation = useMutation({
    mutationFn: (workLogId?: string) => timeApi.stopTimer(workLogId),
    onSuccess: refresh,
  });
  const resumeMutation = useMutation({
    mutationFn: (workLogId: string) => timeApi.resumeTimer(workLogId),
    onSuccess: refresh,
  });

  const manualMutation = useMutation({
    mutationFn: () =>
      timeApi.createManualWorkLog({
        projectId,
        ...(taskId ? { taskId } : {}),
        workDate: manualDate,
        durationSeconds: Math.max(1, Number(manualMinutes)) * 60,
        activityType,
        description: manualDesc,
        isBillable,
      }),
    onSuccess: () => {
      setManualDesc('');
      refresh();
    },
  });

  const submitMutation = useMutation({
    mutationFn: () => timeApi.submitWeeklyTimesheet(weekStart),
    onSuccess: refresh,
  });

  const shiftWeek = (days: number) => {
    const base = new Date(`${weekStart}T06:00:00.000Z`);
    const next = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
    setWeekStart(getIstWeekRange(next).weekStartDate);
  };

  const elapsedLiveSeconds = activeSession
    ? activeSession.workLog.totalSeconds +
      Math.max(0, Math.floor((nowTick - new Date(activeSession.startedAt).getTime()) / 1000))
    : 0;

  const weekly = weeklyQuery.data?.data;
  const activeError =
    startMutation.error ??
    pauseMutation.error ??
    stopMutation.error ??
    resumeMutation.error ??
    manualMutation.error ??
    submitMutation.error;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">My Timesheet & Timer</h1>
          <p className="text-sm text-muted-foreground">
            Server-authoritative time tracking (UTC stored, Asia/Kolkata weekly grid, exact
            seconds).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => shiftWeek(-7)}>
            ← Prev
          </Button>
          <span className="font-mono text-xs font-medium">
            {weekly?.weekStartDate ?? weekStart} to {weekly?.weekEndDate ?? ''}
          </span>
          <Button variant="outline" size="sm" onClick={() => shiftWeek(7)}>
            Next →
          </Button>
        </div>
      </div>

      {activeError instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {activeError.message}
        </div>
      )}

      {/* Active Server Timer */}
      <Card className={activeSession ? 'border-primary/50' : ''}>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Work Timer</CardTitle>
          {activeSession && (
            <Badge variant="success" className="font-mono text-sm">
              ● {formatExactDuration(elapsedLiveSeconds)}
            </Badge>
          )}
        </CardHeader>
        <CardContent>
          {activeSession ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="font-medium">
                  {activeSession.workLog.project.projectCode} — {activeSession.workLog.description}
                </div>
                <div className="text-xs text-muted-foreground">
                  {activeSession.workLog.activityType}
                  {activeSession.workLog.task ? ` • ${activeSession.workLog.task.taskCode}` : ''}
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => pauseMutation.mutate()}>
                  Pause
                </Button>
                <Button size="sm" onClick={() => stopMutation.mutate(activeSession.workLogId)}>
                  Stop & Complete
                </Button>
              </div>
            </div>
          ) : (
            <form
              className="grid gap-3 md:grid-cols-6"
              onSubmit={(e) => {
                e.preventDefault();
                startMutation.mutate();
              }}
            >
              <Select required value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Project...</option>
                {projectsQuery.data?.data.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.projectCode} • {p.name}
                  </option>
                ))}
              </Select>
              <Select value={taskId} onChange={(e) => setTaskId(e.target.value)}>
                <option value="">Task (Optional)</option>
                {tasksQuery.data?.data.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.taskCode} • {t.title}
                  </option>
                ))}
              </Select>
              <Select value={activityType} onChange={(e) => setActivityType(e.target.value)}>
                <option value="DEVELOPMENT">DEVELOPMENT</option>
                <option value="DESIGN">DESIGN</option>
                <option value="TESTING">TESTING</option>
                <option value="MEETING">MEETING</option>
                <option value="RESEARCH">RESEARCH</option>
                <option value="SUPPORT">SUPPORT</option>
              </Select>
              <Input
                className="md:col-span-2"
                required
                placeholder="What are you working on?"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <Button type="submit" disabled={startMutation.isPending}>
                ▶ Start Timer
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Manual Work Log */}
      <Card>
        <CardHeader>
          <CardTitle>Add Manual Entry</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 md:grid-cols-6"
            onSubmit={(e) => {
              e.preventDefault();
              manualMutation.mutate();
            }}
          >
            <Select required value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Project...</option>
              {projectsQuery.data?.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} • {p.name}
                </option>
              ))}
            </Select>
            <Input
              type="date"
              required
              value={manualDate}
              onChange={(e) => setManualDate(e.target.value)}
            />
            <Input
              type="number"
              min={1}
              required
              placeholder="Minutes"
              value={manualMinutes}
              onChange={(e) => setManualMinutes(e.target.value)}
            />
            <Input
              className="md:col-span-2"
              required
              placeholder="Work description"
              value={manualDesc}
              onChange={(e) => setManualDesc(e.target.value)}
            />
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={isBillable}
                  onChange={(e) => setIsBillable(e.target.checked)}
                />
                Billable
              </label>
              <Button type="submit" size="sm" variant="outline" disabled={manualMutation.isPending}>
                + Log
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Weekly Grid */}
      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2">
          <div>
            <CardTitle>Weekly Work Logs</CardTitle>
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              Total: {formatExactDuration(weekly?.totalSeconds ?? 0)} • Billable:{' '}
              {formatExactDuration(weekly?.billableSeconds ?? 0)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={weekly?.submission?.status === 'LOCKED' ? 'success' : 'outline'}>
              {weekly?.submission?.status ?? 'DRAFT'}
            </Badge>
            {(!weekly?.submission ||
              weekly.submission.status === 'DRAFT' ||
              weekly.submission.status === 'REJECTED') && (
              <Button
                size="sm"
                disabled={(weekly?.workLogs.length ?? 0) === 0 || submitMutation.isPending}
                onClick={() => submitMutation.mutate()}
              >
                Submit Weekly Sheet
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {weekly?.submission?.reviewerComment && (
            <div className="mb-4 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Reviewer Comment: {weekly.submission.reviewerComment}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Project / Task</th>
                  <th className="py-2 pr-4">Description</th>
                  <th className="py-2 pr-4">Duration</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {weekly?.workLogs.map((wl) => (
                  <tr key={wl.id}>
                    <td className="py-2.5 pr-4 font-mono text-xs">{wl.workDate.slice(0, 10)}</td>
                    <td className="py-2.5 pr-4">
                      <div className="font-medium">{wl.project.projectCode}</div>
                      {wl.task && (
                        <div className="text-xs text-muted-foreground">{wl.task.taskCode}</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-4">
                      <div>{wl.description}</div>
                      <div className="text-xs text-muted-foreground">
                        {wl.activityType} • {wl.entryMode} • {wl.timeSessions.length} session(s)
                      </div>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs">
                      {formatExactDuration(wl.totalSeconds)}
                    </td>
                    <td className="py-2.5 pr-4">
                      <Badge variant={wl.status === WorkLogStatus.LOCKED ? 'success' : 'outline'}>
                        {wl.status}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-4">
                      {!activeSession &&
                        (wl.status === WorkLogStatus.IN_PROGRESS ||
                          wl.status === WorkLogStatus.COMPLETED ||
                          wl.status === WorkLogStatus.REJECTED) && (
                          <div className="flex gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => resumeMutation.mutate(wl.id)}
                            >
                              Resume
                            </Button>
                            {wl.status === WorkLogStatus.IN_PROGRESS && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => stopMutation.mutate(wl.id)}
                              >
                                Complete
                              </Button>
                            )}
                          </div>
                        )}
                    </td>
                  </tr>
                ))}
                {(weekly?.workLogs.length ?? 0) === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-muted-foreground">
                      No work logs recorded for this week.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
