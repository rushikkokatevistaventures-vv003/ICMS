import { TaskPriority, TaskStatus } from '@icms/shared';
import { apiFetch } from '@/lib/api-client';

export interface TaskSummary {
  id: string;
  taskCode: string;
  projectId: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  startDate: string | null;
  dueDate: string | null;
  estimatedHours: string | null;
  boardPosition: number;
  project: { id: string; projectCode: string; name: string };
  milestone?: { id: string; title: string } | null;
  assignments: Array<{
    employee: { id: string; employeeCode: string; fullName: string };
  }>;
  _count?: { subtasks: number; comments: number; dependencies: number };
}

export interface TaskDetail extends TaskSummary {
  parentTask?: { id: string; taskCode: string; title: string } | null;
  subtasks: Array<{
    id: string;
    taskCode: string;
    title: string;
    status: TaskStatus;
    priority: TaskPriority;
  }>;
  dependencies: Array<{
    dependsOnTask: { id: string; taskCode: string; title: string; status: TaskStatus };
  }>;
  dependents: Array<{
    task: { id: string; taskCode: string; title: string; status: TaskStatus };
  }>;
  comments: Array<{
    id: string;
    body: string;
    createdAt: string;
    author: { id: string; employeeCode: string; fullName: string };
  }>;
  attachments: Array<{
    id: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
  }>;
  statusHistory: Array<{
    id: string;
    fromStatus: TaskStatus | null;
    toStatus: TaskStatus;
    comment: string | null;
    changedAt: string;
    changedBy: { id: string; employeeCode: string; fullName: string };
  }>;
}

export const tasksApi = {
  listTasks: (params?: {
    projectId?: string;
    assigneeId?: string;
    status?: string;
    priority?: string;
    overdue?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.assigneeId) qs.set('assigneeId', params.assigneeId);
    if (params?.status) qs.set('status', params.status);
    if (params?.priority) qs.set('priority', params.priority);
    if (params?.overdue) qs.set('overdue', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<TaskSummary[]>(`/tasks${suffix}`);
  },
  getTask: (id: string) => apiFetch<TaskDetail>(`/tasks/${id}`),
  createTask: (payload: {
    taskCode: string;
    projectId: string;
    parentTaskId?: string;
    title: string;
    description?: string;
    priority?: TaskPriority;
    dueDate?: string;
    assigneeIds?: string[];
  }) => apiFetch<TaskSummary>('/tasks', { method: 'POST', body: JSON.stringify(payload) }),
  updateStatus: (id: string, payload: { status: TaskStatus; comment?: string }) =>
    apiFetch(`/tasks/${id}/status`, { method: 'PATCH', body: JSON.stringify(payload) }),
  addComment: (id: string, body: string) =>
    apiFetch(`/tasks/${id}/comments`, { method: 'POST', body: JSON.stringify({ body }) }),
  addDependency: (id: string, dependsOnTaskId: string) =>
    apiFetch(`/tasks/${id}/dependencies`, {
      method: 'POST',
      body: JSON.stringify({ dependsOnTaskId }),
    }),
};
