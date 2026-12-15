import { API_BASE_URL, apiFetch } from '@/lib/api-client';

export interface DashboardSummary {
  istDate: string;
  weekRange: { weekStartDate: string; weekEndDate: string };
  roles: string[];
  employee?: {
    todayAttendance: {
      status: string;
      totalOfficeSeconds: number;
      totalBreakSeconds: number;
      netOfficeSeconds: number;
    } | null;
    activeTimer: {
      startedAt: string;
      workLog: {
        description: string;
        totalSeconds: number;
        project: { projectCode: string; name: string };
      };
    } | null;
    assignedTasks: Array<{
      id: string;
      taskCode: string;
      title: string;
      priority: string;
      status: string;
      dueDate: string | null;
      project: { projectCode: string };
    }>;
    assignedProjects: Array<{
      id: string;
      projectCode: string;
      name: string;
      status: string;
      deadline: string | null;
    }>;
    todayWorkLogs: Array<{
      id: string;
      description: string;
      totalSeconds: number;
      project: { projectCode: string };
    }>;
    weeklySeconds: number;
    pendingSubmissions: Array<{ id: string; weekStartDate: string; status: string }>;
    upcomingLeaves: Array<{
      id: string;
      startDate: string;
      endDate: string;
      status: string;
      leaveType: { code: string };
    }>;
  };
  projectManager?: {
    managedProjects: Array<{
      id: string;
      projectCode: string;
      name: string;
      status: string;
      memberCount: number;
      totalTasks: number;
      doneTasks: number;
      estimatedHours: number | null;
      actualHours: number;
    }>;
    overdueTasks: Array<{ id: string; taskCode: string; title: string; dueDate: string | null }>;
    blockedTasks: Array<{ id: string; taskCode: string; title: string }>;
    pendingTimesheetApprovals: number;
  };
  hrAdmin?: {
    totalEmployees: number;
    presentCount: number;
    onLeaveToday: number;
    absentCount: number;
    incompleteAttendanceCount: number;
    pendingLeavesCount: number;
    pendingTimesheetsCount: number;
    todayAttendanceSummary: Array<{
      id: string;
      status: string;
      netOfficeSeconds: number;
      employee: { employeeCode: string; fullName: string };
    }>;
  };
  superAdmin?: {
    totalUsers: number;
    activeUsers: number;
    mfaEnabledUsers: number;
    activeProjects: number;
    systemHealth: { database: string };
    recentAudits: Array<{
      id: string;
      action: string;
      entityType: string;
      createdAt: string;
      actorUser: { email: string } | null;
    }>;
  };
}

export interface WorkSummaryReport {
  from: string;
  to: string;
  totalSeconds: number;
  byEmployee: Array<{
    employeeId: string;
    employeeCode: string;
    fullName: string;
    totalSeconds: number;
    billableSeconds: number;
    nonBillableSeconds: number;
  }>;
  byProject: Array<{
    projectId: string;
    projectCode: string;
    name: string;
    totalSeconds: number;
    billableSeconds: number;
  }>;
  byClient: Array<{
    clientId: string;
    clientCode: string;
    clientName: string;
    totalSeconds: number;
    billableSeconds: number;
  }>;
}

export interface AttendanceReport {
  from: string;
  to: string;
  employees: Array<{
    employeeId: string;
    employeeCode: string;
    fullName: string;
    daysRecorded: number;
    incompleteDays: number;
    totalOfficeSeconds: number;
    totalBreakSeconds: number;
    netOfficeSeconds: number;
  }>;
}

export interface LeaveReport {
  from: string;
  to: string;
  totalRequests: number;
  byCategory: Array<{ code: string; name: string; count: number; totalDays: number }>;
  requests: Array<{
    id: string;
    startDate: string;
    endDate: string;
    totalDays: number;
    status: string;
    employee: { employeeCode: string; fullName: string };
    leaveType: { code: string; name: string };
  }>;
}

export interface ProjectsVsActualReport {
  projects: Array<{
    projectId: string;
    projectCode: string;
    name: string;
    clientName: string;
    projectManager: string;
    status: string;
    estimatedHours: number | null;
    actualHours: number;
    billableHours: number;
    varianceHours: number | null;
    activeMembers: number;
    totalAllocationPercent: number;
    totalTasks: number;
    doneTasks: number;
    blockedTasks: number;
    completionPercent: number;
  }>;
}

function buildQs(params: { period?: string; from?: string; to?: string }) {
  const qs = new URLSearchParams();
  if (params.period) qs.set('period', params.period);
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export const reportsApi = {
  getDashboardSummary: () => apiFetch<DashboardSummary>('/dashboards/summary'),
  getWorkSummary: (params: { period?: string; from?: string; to?: string }) =>
    apiFetch<WorkSummaryReport>(`/reports/work-summary${buildQs(params)}`),
  getAttendanceReport: (params: { period?: string; from?: string; to?: string }) =>
    apiFetch<AttendanceReport>(`/reports/attendance${buildQs(params)}`),
  getLeaveReport: (params: { period?: string; from?: string; to?: string }) =>
    apiFetch<LeaveReport>(`/reports/leave${buildQs(params)}`),
  getProjectsVsActual: () => apiFetch<ProjectsVsActualReport>('/reports/projects-vs-actual'),
  getExportUrl: (type: string, params: { period?: string; from?: string; to?: string }) =>
    `${API_BASE_URL}/reports/export/${type}${buildQs(params)}`,
};
