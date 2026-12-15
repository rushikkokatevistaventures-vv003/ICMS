import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  ApprovalStatus,
  EmploymentStatus,
  LeaveRequestStatus,
  PERMISSIONS,
  ProjectStatus,
  RoleCode,
  TaskStatus,
  TimesheetStatus,
  UserStatus,
  formatExactDuration,
  getIstWeekRange,
  toIstDateString,
} from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { toCsv } from './csv.util';
import { ReportFilterQueryDto, ReportPeriod } from './dto/reports.dto';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private hasPermission(auth: AuthContext, key: string): boolean {
    return auth.permissions.includes(key as never);
  }

  private resolveIstDateRange(query: ReportFilterQueryDto): { from: string; to: string } {
    if (query.from && query.to) {
      return { from: query.from.slice(0, 10), to: query.to.slice(0, 10) };
    }

    const now = new Date();
    if (query.period === ReportPeriod.MONTHLY) {
      const todayIst = toIstDateString(now);
      const [y, m] = todayIst.split('-').map(Number);
      const firstDay = `${y}-${String(m).padStart(2, '0')}-01`;
      const lastDate = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
      return { from: firstDay, to: lastDate };
    }

    const week = getIstWeekRange(now);
    return { from: week.weekStartDate, to: week.weekEndDate };
  }

  // -------------------------------------------------------------------------
  // Role-Adaptive Dashboard Summary (Module 01)
  // -------------------------------------------------------------------------

  async getDashboardSummary(auth: AuthContext) {
    const todayStr = toIstDateString(new Date());
    const todayDate = new Date(todayStr);
    const week = getIstWeekRange(new Date());
    const weekStart = new Date(week.weekStartDate);
    const weekEnd = new Date(week.weekEndDate);

    const result: Record<string, unknown> = {
      istDate: todayStr,
      weekRange: week,
      roles: auth.roles,
    };

    // 1. Employee Personal Overview
    if (auth.employeeId) {
      const [
        todayAttendance,
        activeTimer,
        assignedTasks,
        assignedProjects,
        todayWorkLogs,
        weeklyAgg,
        pendingSubmissions,
        upcomingLeaves,
      ] = await Promise.all([
        this.prisma.attendanceRecord.findUnique({
          where: {
            employeeId_attendanceDate: { employeeId: auth.employeeId, attendanceDate: todayDate },
          },
          include: { sessions: { include: { breakSessions: true } } },
        }),
        this.prisma.timeSession.findFirst({
          where: { employeeId: auth.employeeId, endedAt: null },
          include: {
            workLog: {
              include: {
                project: { select: { id: true, projectCode: true, name: true } },
                task: { select: { id: true, taskCode: true, title: true } },
              },
            },
          },
        }),
        this.prisma.task.findMany({
          where: {
            assignments: { some: { employeeId: auth.employeeId } },
            status: { notIn: [TaskStatus.DONE, TaskStatus.CANCELLED] },
          },
          orderBy: [{ dueDate: 'asc' }, { priority: 'desc' }],
          take: 8,
          include: { project: { select: { id: true, projectCode: true, name: true } } },
        }),
        this.prisma.project.findMany({
          where: {
            OR: [
              { projectManagerId: auth.employeeId },
              { members: { some: { employeeId: auth.employeeId, isActive: true } } },
            ],
            status: { in: [ProjectStatus.PLANNED, ProjectStatus.ACTIVE] },
          },
          select: { id: true, projectCode: true, name: true, status: true, deadline: true },
        }),
        this.prisma.workLog.findMany({
          where: { employeeId: auth.employeeId, workDate: todayDate },
          include: { project: { select: { projectCode: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.workLog.aggregate({
          where: {
            employeeId: auth.employeeId,
            workDate: { gte: weekStart, lte: weekEnd },
          },
          _sum: { totalSeconds: true },
        }),
        this.prisma.timesheetSubmission.findMany({
          where: {
            employeeId: auth.employeeId,
            status: { in: [TimesheetStatus.DRAFT, TimesheetStatus.REJECTED] },
          },
          orderBy: { weekStartDate: 'desc' },
        }),
        this.prisma.leaveRequest.findMany({
          where: {
            employeeId: auth.employeeId,
            endDate: { gte: todayDate },
            status: { in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
          },
          include: { leaveType: { select: { code: true, name: true } } },
          orderBy: { startDate: 'asc' },
          take: 5,
        }),
      ]);

      result.employee = {
        todayAttendance,
        activeTimer,
        assignedTasks,
        assignedProjects,
        todayWorkLogs,
        weeklySeconds: weeklyAgg._sum.totalSeconds ?? 0,
        pendingSubmissions,
        upcomingLeaves,
      };
    }

    // 2. Project Manager Overview
    if (
      auth.employeeId &&
      (auth.roles.includes(RoleCode.PROJECT_MANAGER) ||
        this.hasPermission(auth, PERMISSIONS.PROJECTS_UPDATE))
    ) {
      const [managedProjects, overdueTasks, blockedTasks, pendingTimesheetApprovals] =
        await Promise.all([
          this.prisma.project.findMany({
            where: {
              projectManagerId: auth.employeeId,
              status: { in: [ProjectStatus.PLANNED, ProjectStatus.ACTIVE, ProjectStatus.ON_HOLD] },
            },
            include: {
              _count: { select: { members: { where: { isActive: true } }, tasks: true } },
              tasks: { select: { status: true } },
              workLogs: { select: { totalSeconds: true } },
            },
          }),
          this.prisma.task.findMany({
            where: {
              project: { projectManagerId: auth.employeeId },
              dueDate: { lt: todayDate },
              status: { notIn: [TaskStatus.DONE, TaskStatus.CANCELLED] },
            },
            take: 10,
            include: { project: { select: { projectCode: true, name: true } } },
          }),
          this.prisma.task.findMany({
            where: {
              project: { projectManagerId: auth.employeeId },
              status: TaskStatus.BLOCKED,
            },
            take: 10,
            include: { project: { select: { projectCode: true, name: true } } },
          }),
          this.prisma.approval.count({
            where: {
              assignedApproverId: auth.employeeId,
              entityType: 'WEEKLY_TIMESHEET',
              decision: ApprovalStatus.PENDING,
            },
          }),
        ]);

      result.projectManager = {
        managedProjects: managedProjects.map((p) => {
          const totalTasks = p.tasks.length;
          const doneTasks = p.tasks.filter((t) => t.status === TaskStatus.DONE).length;
          const actualSeconds = p.workLogs.reduce((s, w) => s + w.totalSeconds, 0);
          return {
            id: p.id,
            projectCode: p.projectCode,
            name: p.name,
            status: p.status,
            memberCount: p._count.members,
            totalTasks,
            doneTasks,
            estimatedHours: p.estimatedHours ? Number(p.estimatedHours) : null,
            actualHours: Number((actualSeconds / 3600).toFixed(2)),
          };
        }),
        overdueTasks,
        blockedTasks,
        pendingTimesheetApprovals,
      };
    }

    // 3. HR/Admin Overview
    if (
      this.hasPermission(auth, PERMISSIONS.ATTENDANCE_READ_ALL) ||
      this.hasPermission(auth, PERMISSIONS.LEAVE_READ_ALL)
    ) {
      const [
        totalEmployees,
        todayAttendanceRecords,
        onLeaveToday,
        incompleteCount,
        pendingLeaves,
        pendingTimesheets,
      ] = await Promise.all([
        this.prisma.employee.count({
          where: {
            employmentStatus: { in: [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE] },
          },
        }),
        this.prisma.attendanceRecord.findMany({
          where: { attendanceDate: todayDate },
          include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
        }),
        this.prisma.leaveRequest.count({
          where: {
            status: LeaveRequestStatus.APPROVED,
            startDate: { lte: todayDate },
            endDate: { gte: todayDate },
          },
        }),
        this.prisma.attendanceRecord.count({ where: { isIncomplete: true } }),
        this.prisma.leaveRequest.count({ where: { status: LeaveRequestStatus.PENDING } }),
        this.prisma.timesheetSubmission.count({ where: { status: TimesheetStatus.SUBMITTED } }),
      ]);

      const presentCount = todayAttendanceRecords.length;
      result.hrAdmin = {
        totalEmployees,
        presentCount,
        onLeaveToday,
        absentCount: Math.max(0, totalEmployees - presentCount - onLeaveToday),
        incompleteAttendanceCount: incompleteCount,
        pendingLeavesCount: pendingLeaves,
        pendingTimesheetsCount: pendingTimesheets,
        todayAttendanceSummary: todayAttendanceRecords,
      };
    }

    // 4. Super Admin Overview
    if (auth.roles.includes(RoleCode.SUPER_ADMIN)) {
      const [totalUsers, activeUsers, mfaEnabledUsers, activeProjects, recentAudits, dbOk] =
        await Promise.all([
          this.prisma.user.count(),
          this.prisma.user.count({ where: { status: UserStatus.ACTIVE } }),
          this.prisma.mfaConfiguration.count({ where: { isEnabled: true } }),
          this.prisma.project.count({ where: { status: ProjectStatus.ACTIVE } }),
          this.prisma.auditLog.findMany({
            orderBy: { createdAt: 'desc' },
            take: 8,
            include: { actorUser: { select: { email: true } } },
          }),
          this.prisma.ping(),
        ]);

      result.superAdmin = {
        totalUsers,
        activeUsers,
        mfaEnabledUsers,
        activeProjects,
        systemHealth: { database: dbOk ? 'up' : 'down' },
        recentAudits,
      };
    }

    return result;
  }

  // -------------------------------------------------------------------------
  // Operational Reports (Module 10)
  // -------------------------------------------------------------------------

  async getWorkSummaryReport(auth: AuthContext, query: ReportFilterQueryDto) {
    const { from, to } = this.resolveIstDateRange(query);
    const canReadAll = this.hasPermission(auth, PERMISSIONS.WORKLOGS_READ_ALL);
    const canReadTeam = this.hasPermission(auth, PERMISSIONS.WORKLOGS_READ_TEAM);

    if (!canReadAll && !canReadTeam && query.employeeId && query.employeeId !== auth.employeeId) {
      throw new ForbiddenException('You can only view your own work summary report.');
    }

    const scopeWhere: Prisma.WorkLogWhereInput = canReadAll
      ? {}
      : canReadTeam && auth.employeeId
        ? {
            OR: [
              { employeeId: auth.employeeId },
              { project: { projectManagerId: auth.employeeId } },
            ],
          }
        : auth.employeeId
          ? { employeeId: auth.employeeId }
          : { id: '00000000-0000-0000-0000-000000000000' };

    const logs = await this.prisma.workLog.findMany({
      where: {
        ...scopeWhere,
        workDate: { gte: new Date(from), lte: new Date(to) },
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        project: {
          select: {
            id: true,
            projectCode: true,
            name: true,
            client: { select: { id: true, clientCode: true, name: true } },
          },
        },
      },
    });

    const byEmployee = new Map<
      string,
      {
        employeeId: string;
        employeeCode: string;
        fullName: string;
        totalSeconds: number;
        billableSeconds: number;
        nonBillableSeconds: number;
      }
    >();
    const byProject = new Map<
      string,
      {
        projectId: string;
        projectCode: string;
        name: string;
        totalSeconds: number;
        billableSeconds: number;
      }
    >();
    const byClient = new Map<
      string,
      {
        clientId: string;
        clientCode: string;
        clientName: string;
        totalSeconds: number;
        billableSeconds: number;
      }
    >();

    for (const log of logs) {
      const empEntry = byEmployee.get(log.employeeId) ?? {
        employeeId: log.employee.id,
        employeeCode: log.employee.employeeCode,
        fullName: log.employee.fullName,
        totalSeconds: 0,
        billableSeconds: 0,
        nonBillableSeconds: 0,
      };
      empEntry.totalSeconds += log.totalSeconds;
      if (log.isBillable) empEntry.billableSeconds += log.totalSeconds;
      else empEntry.nonBillableSeconds += log.totalSeconds;
      byEmployee.set(log.employeeId, empEntry);

      const prjEntry = byProject.get(log.projectId) ?? {
        projectId: log.project.id,
        projectCode: log.project.projectCode,
        name: log.project.name,
        totalSeconds: 0,
        billableSeconds: 0,
      };
      prjEntry.totalSeconds += log.totalSeconds;
      if (log.isBillable) prjEntry.billableSeconds += log.totalSeconds;
      byProject.set(log.projectId, prjEntry);

      const clientKey = log.project.client?.id ?? 'INTERNAL';
      const cliEntry = byClient.get(clientKey) ?? {
        clientId: clientKey,
        clientCode: log.project.client?.clientCode ?? 'INT',
        clientName: log.project.client?.name ?? 'Internal / Non-Client',
        totalSeconds: 0,
        billableSeconds: 0,
      };
      cliEntry.totalSeconds += log.totalSeconds;
      if (log.isBillable) cliEntry.billableSeconds += log.totalSeconds;
      byClient.set(clientKey, cliEntry);
    }

    return {
      from,
      to,
      totalSeconds: logs.reduce((s, l) => s + l.totalSeconds, 0),
      byEmployee: Array.from(byEmployee.values()),
      byProject: Array.from(byProject.values()),
      byClient: Array.from(byClient.values()),
    };
  }

  async getAttendanceReport(query: ReportFilterQueryDto) {
    const { from, to } = this.resolveIstDateRange(query);

    const records = await this.prisma.attendanceRecord.findMany({
      where: {
        attendanceDate: { gte: new Date(from), lte: new Date(to) },
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
      },
    });

    const grouped = new Map<
      string,
      {
        employeeId: string;
        employeeCode: string;
        fullName: string;
        daysRecorded: number;
        incompleteDays: number;
        totalOfficeSeconds: number;
        totalBreakSeconds: number;
        netOfficeSeconds: number;
      }
    >();

    for (const r of records) {
      const entry = grouped.get(r.employeeId) ?? {
        employeeId: r.employee.id,
        employeeCode: r.employee.employeeCode,
        fullName: r.employee.fullName,
        daysRecorded: 0,
        incompleteDays: 0,
        totalOfficeSeconds: 0,
        totalBreakSeconds: 0,
        netOfficeSeconds: 0,
      };
      entry.daysRecorded += 1;
      if (r.isIncomplete) entry.incompleteDays += 1;
      entry.totalOfficeSeconds += r.totalOfficeSeconds;
      entry.totalBreakSeconds += r.totalBreakSeconds;
      entry.netOfficeSeconds += r.netOfficeSeconds;
      grouped.set(r.employeeId, entry);
    }

    return {
      from,
      to,
      employees: Array.from(grouped.values()),
    };
  }

  async getLeaveReport(query: ReportFilterQueryDto) {
    const { from, to } = this.resolveIstDateRange(query);

    const requests = await this.prisma.leaveRequest.findMany({
      where: {
        startDate: { lte: new Date(to) },
        endDate: { gte: new Date(from) },
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        leaveType: { select: { code: true, name: true } },
      },
    });

    const byCategory = new Map<
      string,
      { code: string; name: string; count: number; totalDays: number }
    >();
    for (const req of requests) {
      if (
        req.status === LeaveRequestStatus.CANCELLED ||
        req.status === LeaveRequestStatus.REJECTED
      ) {
        continue;
      }
      const entry = byCategory.get(req.leaveType.code) ?? {
        code: req.leaveType.code,
        name: req.leaveType.name,
        count: 0,
        totalDays: 0,
      };
      entry.count += 1;
      entry.totalDays += Number(req.totalDays);
      byCategory.set(req.leaveType.code, entry);
    }

    return {
      from,
      to,
      totalRequests: requests.length,
      byCategory: Array.from(byCategory.values()),
      requests: requests.map((r) => ({
        id: r.id,
        employee: r.employee,
        leaveType: r.leaveType,
        startDate: r.startDate,
        endDate: r.endDate,
        totalDays: Number(r.totalDays),
        status: r.status,
      })),
    };
  }

  async getProjectsVsActualReport(auth: AuthContext, query: ReportFilterQueryDto) {
    const canReadAll = this.hasPermission(auth, PERMISSIONS.PROJECTS_READ_ALL);
    const scopeWhere: Prisma.ProjectWhereInput = canReadAll
      ? {}
      : auth.employeeId
        ? {
            OR: [
              { projectManagerId: auth.employeeId },
              { members: { some: { employeeId: auth.employeeId, isActive: true } } },
            ],
          }
        : { id: '00000000-0000-0000-0000-000000000000' };

    const projects = await this.prisma.project.findMany({
      where: {
        ...scopeWhere,
        ...(query.projectId ? { id: query.projectId } : {}),
      },
      include: {
        client: { select: { name: true } },
        projectManager: { select: { fullName: true } },
        members: { where: { isActive: true }, select: { allocationPercent: true } },
        tasks: { select: { status: true } },
        workLogs: { select: { totalSeconds: true, isBillable: true } },
      },
      orderBy: { projectCode: 'asc' },
    });

    return {
      projects: projects.map((p) => {
        const actualSeconds = p.workLogs.reduce((s, w) => s + w.totalSeconds, 0);
        const billableSeconds = p.workLogs
          .filter((w) => w.isBillable)
          .reduce((s, w) => s + w.totalSeconds, 0);
        const actualHours = Number((actualSeconds / 3600).toFixed(2));
        const estimatedHours = p.estimatedHours ? Number(p.estimatedHours) : null;
        const totalTasks = p.tasks.length;
        const doneTasks = p.tasks.filter((t) => t.status === TaskStatus.DONE).length;
        const blockedTasks = p.tasks.filter((t) => t.status === TaskStatus.BLOCKED).length;

        return {
          projectId: p.id,
          projectCode: p.projectCode,
          name: p.name,
          clientName: p.client?.name ?? 'Internal',
          projectManager: p.projectManager.fullName,
          status: p.status,
          estimatedHours,
          actualHours,
          actualSeconds,
          billableHours: Number((billableSeconds / 3600).toFixed(2)),
          varianceHours:
            estimatedHours !== null ? Number((estimatedHours - actualHours).toFixed(2)) : null,
          activeMembers: p.members.length,
          totalAllocationPercent: p.members.reduce((s, m) => s + (m.allocationPercent ?? 0), 0),
          totalTasks,
          doneTasks,
          blockedTasks,
          completionPercent: totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0,
        };
      }),
    };
  }

  async exportCsv(auth: AuthContext, type: string, query: ReportFilterQueryDto) {
    if (type === 'work-summary') {
      const report = await this.getWorkSummaryReport(auth, query);
      return {
        filename: `icms-work-summary-${report.from}-to-${report.to}.csv`,
        csv: toCsv(
          ['Employee Code', 'Employee Name', 'Total Duration', 'Billable', 'Non-Billable'],
          report.byEmployee.map((e) => [
            e.employeeCode,
            e.fullName,
            formatExactDuration(e.totalSeconds),
            formatExactDuration(e.billableSeconds),
            formatExactDuration(e.nonBillableSeconds),
          ]),
        ),
      };
    }

    if (type === 'attendance') {
      if (!this.hasPermission(auth, PERMISSIONS.REPORTS_READ_ATTENDANCE)) {
        throw new ForbiddenException('Attendance report permission required.');
      }
      const report = await this.getAttendanceReport(query);
      return {
        filename: `icms-attendance-${report.from}-to-${report.to}.csv`,
        csv: toCsv(
          [
            'Employee Code',
            'Employee Name',
            'Days',
            'Incomplete',
            'Total Office',
            'Breaks',
            'Net Office',
          ],
          report.employees.map((e) => [
            e.employeeCode,
            e.fullName,
            e.daysRecorded,
            e.incompleteDays,
            formatExactDuration(e.totalOfficeSeconds),
            formatExactDuration(e.totalBreakSeconds),
            formatExactDuration(e.netOfficeSeconds),
          ]),
        ),
      };
    }

    if (type === 'leave') {
      if (!this.hasPermission(auth, PERMISSIONS.REPORTS_READ_LEAVE)) {
        throw new ForbiddenException('Leave report permission required.');
      }
      const report = await this.getLeaveReport(query);
      return {
        filename: `icms-leave-${report.from}-to-${report.to}.csv`,
        csv: toCsv(
          ['Employee Code', 'Employee Name', 'Category', 'Start', 'End', 'Days', 'Status'],
          report.requests.map((r) => [
            r.employee.employeeCode,
            r.employee.fullName,
            r.leaveType.code,
            new Date(r.startDate).toISOString().slice(0, 10),
            new Date(r.endDate).toISOString().slice(0, 10),
            r.totalDays,
            r.status,
          ]),
        ),
      };
    }

    if (type === 'projects-vs-actual') {
      if (!this.hasPermission(auth, PERMISSIONS.REPORTS_READ_PROJECTS)) {
        throw new ForbiddenException('Project report permission required.');
      }
      const report = await this.getProjectsVsActualReport(auth, query);
      return {
        filename: `icms-projects-vs-actual.csv`,
        csv: toCsv(
          [
            'Code',
            'Project',
            'Client',
            'Status',
            'Est Hours',
            'Actual Hours',
            'Tasks Done',
            'Total Tasks',
          ],
          report.projects.map((p) => [
            p.projectCode,
            p.name,
            p.clientName,
            p.status,
            p.estimatedHours ?? '',
            p.actualHours,
            p.doneTasks,
            p.totalTasks,
          ]),
        ),
      };
    }

    throw new BadRequestException(`Unsupported report export type: ${type}`);
  }
}
