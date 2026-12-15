import { TaskStatus } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ApiError } from '@/lib/api-client';
import { tasksApi } from '../tasks.api';

export function TaskDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();

  const [commentBody, setCommentBody] = React.useState('');
  const [subtaskCode, setSubtaskCode] = React.useState('');
  const [subtaskTitle, setSubtaskTitle] = React.useState('');

  const taskQuery = useQuery({
    queryKey: ['task', id],
    queryFn: () => tasksApi.getTask(id),
    enabled: Boolean(id),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['task', id] });

  const statusMutation = useMutation({
    mutationFn: (status: TaskStatus) => tasksApi.updateStatus(id, { status }),
    onSuccess: refresh,
  });

  const commentMutation = useMutation({
    mutationFn: () => tasksApi.addComment(id, commentBody),
    onSuccess: () => {
      setCommentBody('');
      void refresh();
    },
  });

  const subtaskMutation = useMutation({
    mutationFn: () =>
      tasksApi.createTask({
        taskCode: subtaskCode,
        projectId: taskQuery.data!.data.projectId,
        parentTaskId: id,
        title: subtaskTitle,
      }),
    onSuccess: () => {
      setSubtaskCode('');
      setSubtaskTitle('');
      void refresh();
    },
  });

  const task = taskQuery.data?.data;
  if (taskQuery.isLoading)
    return <div className="text-sm text-muted-foreground">Loading task...</div>;
  if (!task) return <div className="text-sm text-rose-600">Task not found or access denied.</div>;

  const activeError = statusMutation.error ?? subtaskMutation.error;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/tasks" className="text-xs text-primary hover:underline">
            ← Back to Tasks
          </Link>
          <div className="mt-1 flex items-center gap-2">
            <Badge variant="outline" className="font-mono">
              {task.taskCode}
            </Badge>
            <h1 className="text-2xl font-semibold tracking-tight">{task.title}</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Project: {task.project.projectCode} • {task.project.name}
            {task.dueDate ? ` • Due ${task.dueDate.slice(0, 10)}` : ''}
          </p>
        </div>

        <Select
          className="w-44"
          value={task.status}
          onChange={(e) => statusMutation.mutate(e.target.value as TaskStatus)}
        >
          {Object.values(TaskStatus).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </div>

      {activeError instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {activeError.message}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Subtasks ({task.subtasks.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              className="flex gap-2 border-b pb-3"
              onSubmit={(e) => {
                e.preventDefault();
                subtaskMutation.mutate();
              }}
            >
              <Input
                className="w-28"
                required
                placeholder="Code"
                value={subtaskCode}
                onChange={(e) => setSubtaskCode(e.target.value)}
              />
              <Input
                className="flex-1"
                required
                placeholder="Subtask title"
                value={subtaskTitle}
                onChange={(e) => setSubtaskTitle(e.target.value)}
              />
              <Button type="submit" size="sm">
                Add
              </Button>
            </form>
            <div className="divide-y text-sm">
              {task.subtasks.map((st) => (
                <div key={st.id} className="flex items-center justify-between py-2">
                  <Link to={`/tasks/${st.id}`} className="text-primary hover:underline">
                    {st.taskCode} • {st.title}
                  </Link>
                  <Badge variant="outline">{st.status}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Dependencies & Status History</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div>
              <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                Blocked By ({task.dependencies.length})
              </div>
              {task.dependencies.map((d) => (
                <div key={d.dependsOnTask.id} className="flex justify-between py-1">
                  <span>
                    {d.dependsOnTask.taskCode} • {d.dependsOnTask.title}
                  </span>
                  <Badge variant="outline">{d.dependsOnTask.status}</Badge>
                </div>
              ))}
              {task.dependencies.length === 0 && (
                <p className="text-xs text-muted-foreground">No blocking dependencies.</p>
              )}
            </div>

            <div>
              <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                Status History
              </div>
              <div className="space-y-1.5 text-xs">
                {task.statusHistory.map((h) => (
                  <div key={h.id} className="flex justify-between text-muted-foreground">
                    <span>
                      {h.fromStatus ?? 'NEW'} → <strong>{h.toStatus}</strong> (
                      {h.changedBy.fullName})
                    </span>
                    <span className="font-mono">
                      {new Date(h.changedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Comments ({task.comments.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              commentMutation.mutate();
            }}
          >
            <Input
              required
              placeholder="Write a comment..."
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
            />
            <Button type="submit" disabled={commentMutation.isPending}>
              Post
            </Button>
          </form>
          <div className="divide-y text-sm">
            {task.comments.map((c) => (
              <div key={c.id} className="py-2.5">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{c.author.fullName}</span>
                  <span>
                    {new Date(c.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </span>
                </div>
                <p className="mt-1">{c.body}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
