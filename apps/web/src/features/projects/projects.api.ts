import { DeliverableStatus, MilestoneStatus, ProjectStatus } from '@icms/shared';
import { apiFetch } from '@/lib/api-client';

export interface ProjectSummary {
  id: string;
  projectCode: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  startDate: string | null;
  deadline: string | null;
  estimatedHours: string | null;
  actualHours: number;
  actualSeconds: number;
  isBillableDefault: boolean;
  client?: { id: string; clientCode: string; name: string } | null;
  projectManager: { id: string; employeeCode: string; fullName: string };
  _count?: { members: number; tasks: number; milestones: number };
}

export interface ProjectDetail extends ProjectSummary {
  members: Array<{
    id: string;
    employeeId: string;
    projectRole: string;
    allocationPercent: number | null;
    assignedAt: string;
    isActive: boolean;
    employee: { id: string; employeeCode: string; fullName: string; workEmail: string };
  }>;
  milestones: Array<{
    id: string;
    title: string;
    description: string | null;
    dueDate: string | null;
    status: MilestoneStatus;
  }>;
  deliverables: Array<{
    id: string;
    title: string;
    description: string | null;
    dueDate: string | null;
    status: DeliverableStatus;
    milestone?: { id: string; title: string } | null;
  }>;
  documents: Array<{
    id: string;
    title: string;
    docType: string;
    externalUrl: string | null;
    storageKey: string | null;
    sizeBytes: number | null;
    createdAt: string;
    uploadedBy: { id: string; fullName: string };
  }>;
}

export const projectsApi = {
  listProjects: (params?: { scope?: 'mine' | 'all'; status?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.status) qs.set('status', params.status);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<ProjectSummary[]>(`/projects${suffix}`);
  },
  getProject: (id: string) => apiFetch<ProjectDetail>(`/projects/${id}`),
  createProject: (payload: {
    projectCode: string;
    name: string;
    description?: string;
    clientId?: string;
    projectManagerId: string;
    status?: ProjectStatus;
    startDate?: string;
    deadline?: string;
    estimatedHours?: number;
  }) => apiFetch<ProjectSummary>('/projects', { method: 'POST', body: JSON.stringify(payload) }),
  updateProject: (id: string, payload: { status?: ProjectStatus }) =>
    apiFetch<ProjectSummary>(`/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  addMember: (
    projectId: string,
    payload: { employeeId: string; projectRole?: string; allocationPercent?: number },
  ) =>
    apiFetch(`/projects/${projectId}/members`, { method: 'POST', body: JSON.stringify(payload) }),
  removeMember: (projectId: string, memberId: string) =>
    apiFetch(`/projects/${projectId}/members/${memberId}`, { method: 'DELETE' }),
  createMilestone: (
    projectId: string,
    payload: { title: string; dueDate?: string; status?: MilestoneStatus },
  ) =>
    apiFetch(`/projects/${projectId}/milestones`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createDeliverable: (
    projectId: string,
    payload: { title: string; milestoneId?: string; dueDate?: string },
  ) =>
    apiFetch(`/projects/${projectId}/deliverables`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  addDocumentLink: (
    projectId: string,
    payload: { title: string; docType: string; externalUrl: string },
  ) =>
    apiFetch(`/projects/${projectId}/documents`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
