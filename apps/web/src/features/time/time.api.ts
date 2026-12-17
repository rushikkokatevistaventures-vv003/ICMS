import {
  ApprovalEntityType,
  ApprovalStatus,
  AttendanceStatus,
  LeaveDurationType,
  LeaveRequestStatus,
  OfficeHoursConfig,
  TimesheetStatus,
  WorkLogEntryMode,
  WorkLogStatus,
} from '@icms/shared';
import { apiFetch } from '@/lib/api-client';

export interface ActiveTimerResponse {
  activeSession: {
    id: string;
    workLogId: string;
    startedAt: string;
    workLog: {
      id: string;
      activityType: string;
      description: string;
      totalSeconds: number;
      project: { id: string; projectCode: string; name: string };
      task?: { id: string; taskCode: string; title: string } | null;
    };
  } | null;
  serverNow: string;
}

export interface WorkLogItem {
  id: string;
  workDate: string;
  activityType: string;
  description: string;
  comments: string | null;
  isBillable: boolean;
  entryMode: WorkLogEntryMode;
  status: WorkLogStatus;
  totalSeconds: number;
  project: { id: string; projectCode: string; name: string };
  task?: { id: string; taskCode: string; title: string } | null;
  timeSessions: Array<{
    id: string;
    startedAt: string;
    endedAt: string | null;
    durationSeconds: number | null;
  }>;
}

export interface WeeklyTimesheetResponse {
  employeeId: string;
  weekStartDate: string;
  weekEndDate: string;
  totalSeconds: number;
  billableSeconds: number;
  submission: {
    id: string;
    status: TimesheetStatus;
    submittedAt: string | null;
    lockedAt: string | null;
    reviewerComment: string | null;
  } | null;
  workLogs: WorkLogItem[];
}

export interface AttendanceSessionItem {
  id: string;
  originalCheckInAt: string;
  originalCheckOutAt: string | null;
  effectiveCheckInAt: string;
  effectiveCheckOutAt: string | null;
  isCorrected: boolean;
  breakSessions: Array<{
    id: string;
    effectiveStartedAt: string;
    effectiveEndedAt: string | null;
    durationSeconds: number | null;
  }>;
}

export interface AttendanceRecordItem {
  id: string;
  attendanceDate: string;
  status: AttendanceStatus;
  isIncomplete: boolean;
  totalOfficeSeconds: number;
  totalBreakSeconds: number;
  netOfficeSeconds: number;
  employee?: { id: string; employeeCode: string; fullName: string };
  sessions: AttendanceSessionItem[];
}

export interface LeaveTypeItem {
  id: string;
  code: string;
  name: string;
}

export interface LeaveRequestItem {
  id: string;
  startDate: string;
  endDate: string;
  durationType: LeaveDurationType;
  totalDays: string;
  reason: string;
  status: LeaveRequestStatus;
  rejectionComment: string | null;
  leaveType: LeaveTypeItem;
  employee?: { id: string; employeeCode: string; fullName: string };
}

export interface ApprovalInboxItem {
  id: string;
  entityType: ApprovalEntityType;
  decision: ApprovalStatus;
  comment: string | null;
  createdAt: string;
  requesterEmployee: { id: string; employeeCode: string; fullName: string };
  assignedApprover: { id: string; employeeCode: string; fullName: string };
  timesheetSubmission?: {
    id: string;
    weekStartDate: string;
    weekEndDate: string;
    totalSeconds: number;
    billableSeconds: number;
  } | null;
  leaveRequest?: {
    id: string;
    startDate: string;
    endDate: string;
    durationType: LeaveDurationType;
    totalDays: string;
    reason: string;
    leaveType: { code: string; name: string };
  } | null;
  correctionRequest?: {
    id: string;
    correctionType: string;
    reason: string;
    originalPayload: Record<string, unknown>;
    proposedPayload: Record<string, unknown>;
  } | null;
}

export const timeApi = {
  // Timers & Timesheets
  getActiveTimer: () => apiFetch<ActiveTimerResponse>('/timers/active'),
  startTimer: (payload: {
    projectId: string;
    taskId?: string;
    activityType: string;
    description: string;
    isBillable?: boolean;
  }) => apiFetch('/timers/start', { method: 'POST', body: JSON.stringify(payload) }),
  pauseTimer: () => apiFetch('/timers/pause', { method: 'POST' }),
  resumeTimer: (workLogId: string) =>
    apiFetch('/timers/resume', { method: 'POST', body: JSON.stringify({ workLogId }) }),
  stopTimer: (workLogId?: string) =>
    apiFetch('/timers/stop', { method: 'POST', body: JSON.stringify({ workLogId }) }),
  createManualWorkLog: (payload: {
    projectId: string;
    taskId?: string;
    workDate: string;
    durationSeconds: number;
    activityType: string;
    description: string;
    isBillable?: boolean;
  }) => apiFetch('/work-logs', { method: 'POST', body: JSON.stringify(payload) }),
  deleteWorkLog: (id: string) => apiFetch(`/work-logs/${id}`, { method: 'DELETE' }),
  getWeeklyTimesheet: (weekStartDate?: string) =>
    apiFetch<WeeklyTimesheetResponse>(
      `/timesheets/weekly${weekStartDate ? `?weekStartDate=${weekStartDate}` : ''}`,
    ),
  submitWeeklyTimesheet: (weekStartDate: string) =>
    apiFetch('/timesheets/submit', { method: 'POST', body: JSON.stringify({ weekStartDate }) }),
  listTeamSubmissions: () =>
    apiFetch<
      Array<{
        id: string;
        weekStartDate: string;
        weekEndDate: string;
        totalSeconds: number;
        status: TimesheetStatus;
        employee: { id: string; employeeCode: string; fullName: string };
      }>
    >('/timesheets/team'),

  // Attendance & Office Hours
  getOfficeHours: () => apiFetch<OfficeHoursConfig>('/attendance/office-hours'),
  updateOfficeHours: (payload: OfficeHoursConfig) =>
    apiFetch<OfficeHoursConfig>('/attendance/office-hours', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getTodayAttendance: () =>
    apiFetch<{
      attendanceDate: string;
      serverNow: string;
      officeHours?: OfficeHoursConfig;
      record: AttendanceRecordItem | null;
    }>('/attendance/today'),
  checkIn: () => apiFetch('/attendance/check-in', { method: 'POST' }),
  startBreak: () => apiFetch('/attendance/break/start', { method: 'POST' }),
  endBreak: () => apiFetch('/attendance/break/end', { method: 'POST' }),
  checkOut: () => apiFetch('/attendance/check-out', { method: 'POST' }),
  listAttendanceRecords: (params?: { isIncomplete?: boolean }) =>
    apiFetch<AttendanceRecordItem[]>(
      `/attendance/records${params?.isIncomplete ? '?isIncomplete=true' : ''}`,
    ),
  requestAttendanceCorrection: (
    recordId: string,
    payload: { proposedCheckInAt?: string; proposedCheckOutAt?: string; reason: string },
  ) =>
    apiFetch(`/attendance/records/${recordId}/corrections`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Leave & Holidays
  listLeaveTypes: () => apiFetch<LeaveTypeItem[]>('/leave/types'),
  listLeaveRequests: () => apiFetch<LeaveRequestItem[]>('/leave/requests'),
  createLeaveRequest: (payload: {
    leaveTypeId: string;
    startDate: string;
    endDate: string;
    durationType: LeaveDurationType;
    reason: string;
  }) => apiFetch('/leave/requests', { method: 'POST', body: JSON.stringify(payload) }),
  cancelLeaveRequest: (id: string) =>
    apiFetch(`/leave/requests/${id}/cancel`, { method: 'POST', body: JSON.stringify({}) }),
  getLeaveCalendar: () =>
    apiFetch<
      Array<{
        id: string;
        startDate: string;
        endDate: string;
        durationType: LeaveDurationType;
        totalDays: string;
        employee: { id: string; employeeCode: string; fullName: string };
      }>
    >('/leave/calendar'),
  listHolidays: () =>
    apiFetch<Array<{ id: string; holidayDate: string; name: string; isOptional: boolean }>>(
      '/holidays',
    ),
  createHoliday: (payload: { holidayDate: string; name: string; isOptional?: boolean }) =>
    apiFetch('/holidays', { method: 'POST', body: JSON.stringify(payload) }),

  // Approvals
  listApprovalInbox: (entityType?: string) =>
    apiFetch<ApprovalInboxItem[]>(
      `/approvals/inbox${entityType ? `?entityType=${entityType}` : ''}`,
    ),
  approveRequest: (id: string, comment?: string) =>
    apiFetch(`/approvals/${id}/approve`, { method: 'POST', body: JSON.stringify({ comment }) }),
  rejectRequest: (id: string, comment: string) =>
    apiFetch(`/approvals/${id}/reject`, { method: 'POST', body: JSON.stringify({ comment }) }),
};
