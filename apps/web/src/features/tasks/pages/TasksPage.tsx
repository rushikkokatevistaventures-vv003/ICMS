import { PERMISSIONS, TaskPriority, TaskStatus } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { projectsApi } from '@/features/projects/projects.api';
import { ApiError } from '@/lib/api-client';
import { tasksApi } from '../tasks.api';

const KANBAN_COLUMNS: readonly TaskStatus[] = [
  TaskStatus.BACKLOG,
  TaskStatus.TODO,
  TaskStatus.IN_PROGRESS,
  TaskStatus.IN_REVIEW,
  TaskStatus.BLOCKED,
  TaskStatus.DONE,
];

const PRIORITY_VARIANT: Record<TaskPriority, 'secondary' | 'outline' | 'warning' | 'destructive'> =
  {
    [TaskPriority.LOW]: 'secondary',
    [TaskPriority.MEDIUM]: 'outline',
    [TaskPriority.HIGH]: 'warning',
    [TaskPriority.URGENT]: 'destructive',
  };

export function TasksPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canCreate = hasPermission(PERMISSIONS.TASKS_CREATE);

  const [scopeTab, setScopeTab] = React.useState<'mine' | 'all' | 'overdue'>('mine');
  const [viewMode, setViewMode] = React.useState<'list' | 'kanban'>('kanban');
  const [projectFilter, setProjectFilter] = React.useState('');
  const [showCreate, setShowCreate] = React.useState(false);

  const [taskCode, setTaskCode] = React.useState('');
  const [projectId, setProjectId] = React.useState('');
  const [title, setTitle] = React.useState('');
  const [priority, setPriority] = React.useState<TaskPriority>(TaskPriority.MEDIUM);
  const [dueDate, setDueDate] = React.useState('');

  const tasksQuery = useQuery({
    queryKey: ['tasks', { scopeTab, projectFilter }],
    queryFn: () =>
      tasksApi.listTasks({
        ...(projectFilter ? { projectId: projectFilter } : {}),
        ...(scopeTab === 'mine' ? { assigneeId: 'me' } : {}),
        ...(scopeTab === 'overdue' ? { overdue: true } : {}),
      }),
  });

  const projectsQuery = useQuery({
    queryKey: ['projects', 'task-filter'],
    queryFn: () => projectsApi.listProjects(),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      tasksApi.createTask({
        taskCode,
        projectId,
        title,
        priority,
        ...(dueDate ? { dueDate } : {}),
      }),
    onSuccess: () => {
      setShowCreate(false);
      setTaskCode('');
      setTitle('');
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: TaskStatus }) =>
      tasksApi.updateStatus(id, { status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tasks'] }),
  });

  const tasks = tasksQuery.data?.data ?? [];
  const projects = projectsQuery.data?.data ?? [];
  const activeError = createMutation.error ?? statusMutation.error;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
          <p className="text-sm text-muted-foreground">
            Work execution across Kanban boards, lists, subtasks, and blocking dependencies.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border bg-card p-1">
            <Button
              size="sm"
              variant={viewMode === 'list' ? 'default' : 'ghost'}
              onClick={() => setViewMode('list')}
            >
              List
            </Button>
            <Button
              size="sm"
              variant={viewMode === 'kanban' ? 'default' : 'ghost'}
              onClick={() => setViewMode('kanban')}
            >
              Kanban
            </Button>
          </div>
          {canCreate && (
            <Button onClick={() => setShowCreate((v) => !v)}>
              {showCreate ? 'Cancel' : '+ New Task'}
            </Button>
          )}
        </div>
      </div>

      {activeError instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {activeError.message}
        </div>
      )}

      {showCreate && canCreate && (
        <Card>
          <CardHeader>
            <CardTitle>Create Task</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4 md:grid-cols-5"
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="task-project">Project</Label>
                <Select
                  id="task-project"
                  required
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                >
                  <option value="">Select project...</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.projectCode} • {p.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-code">Task Code</Label>
                <Input
                  id="task-code"
                  required
                  placeholder="PRJ1-101"
                  value={taskCode}
                  onChange={(e) => setTaskCode(e.target.value)}
                />
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="task-title">Title</Label>
                <Input
                  id="task-title"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-priority">Priority</Label>
                <Select
                  id="task-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TaskPriority)}
                >
                  {Object.values(TaskPriority).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-due">Due Date</Label>
                <Input
                  id="task-due"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
              <div className="flex items-end">
                <Button type="submit" disabled={createMutation.isPending}>
                  Create Task
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {(
            [
              ['mine', 'My Tasks'],
              ['all', 'All Accessible'],
              ['overdue', 'Overdue'],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              variant={scopeTab === key ? 'default' : 'outline'}
              onClick={() => setScopeTab(key)}
            >
              {label}
            </Button>
          ))}
        </div>

        <Select
          className="w-56"
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
        >
          <option value="">All Projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.projectCode} • {p.name}
            </option>
          ))}
        </Select>
      </div>

      {viewMode === 'list' ? (
        <Card>
          <CardContent className="pt-5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4">Code</th>
                    <th className="py-2 pr-4">Task</th>
                    <th className="py-2 pr-4">Project</th>
                    <th className="py-2 pr-4">Priority</th>
                    <th className="py-2 pr-4">Due</th>
                    <th className="py-2 pr-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {tasks.map((t) => (
                    <tr key={t.id} className="hover:bg-muted/40">
                      <td className="py-2.5 pr-4 font-mono text-xs">{t.taskCode}</td>
                      <td className="py-2.5 pr-4">
                        <Link
                          to={`/tasks/${t.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {t.title}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-muted-foreground">
                        {t.project.projectCode}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge variant={PRIORITY_VARIANT[t.priority]}>{t.priority}</Badge>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs">
                        {t.dueDate ? t.dueDate.slice(0, 10) : '—'}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Select
                          className="h-8 w-36 text-xs"
                          value={t.status}
                          onChange={(e) =>
                            statusMutation.mutate({
                              id: t.id,
                              status: e.target.value as TaskStatus,
                            })
                          }
                        >
                          {Object.values(TaskStatus).map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </Select>
                      </td>
                    </tr>
                  ))}
                  {tasks.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-muted-foreground">
                        No tasks match the current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 overflow-x-auto pb-2 md:grid-cols-3 xl:grid-cols-6">
          {KANBAN_COLUMNS.map((col) => {
            const colTasks = tasks.filter((t) => t.status === col);
            return (
              <div
                key={col}
                className="flex min-w-[220px] flex-col rounded-lg border bg-muted/40 p-3"
              >
                <div className="mb-3 flex items-center justify-between text-xs font-semibold">
                  <span>{col}</span>
                  <Badge variant="outline">{colTasks.length}</Badge>
                </div>
                <div className="space-y-2.5">
                  {colTasks.map((t) => (
                    <div key={t.id} className="rounded-md border bg-card p-3 shadow-sm">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {t.taskCode}
                        </span>
                        <Badge variant={PRIORITY_VARIANT[t.priority]}>{t.priority}</Badge>
                      </div>
                      <Link
                        to={`/tasks/${t.id}`}
                        className="mt-1.5 block text-sm font-medium hover:text-primary hover:underline"
                      >
                        {t.title}
                      </Link>
                      {t.dueDate && (
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          Due: {t.dueDate.slice(0, 10)}
                        </div>
                      )}
                      <Select
                        className="mt-2 h-7 text-xs"
                        value={t.status}
                        onChange={(e) =>
                          statusMutation.mutate({ id: t.id, status: e.target.value as TaskStatus })
                        }
                      >
                        {Object.values(TaskStatus).map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
