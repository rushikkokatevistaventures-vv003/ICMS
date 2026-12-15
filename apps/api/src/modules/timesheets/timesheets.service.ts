import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalEntityType,
  ApprovalStatus,
  CorrectionType,
  PERMISSIONS,
  RoleCode,
  TimesheetStatus,
  WorkLogEntryMode,
  WorkLogStatus,
  getIstWeekRange,
  toIstDateString,
} from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { ProjectsService } from '../projects/projects.service';
import {
  CreateManualWorkLogDto,
  RequestTimesheetCorrectionDto,
  StartTimerDto,
  UpdateWorkLogDto,
  WeeklyTimesheetQueryDto,
} from './dto/timesheets.dto';

const EDITABLE_WORKLOG_STATUSES = new Set<string>([
  WorkLogStatus.IN_PROGRESS,
  WorkLogStatus.COMPLETED,
  WorkLogStatus.REJECTED,
]);

@Injectable()
export class TimesheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly approvalsService: ApprovalsService,
    private readonly audit: AuditService,
  ) {}

  private assertEmployeeActor(actor: AuthContext): string {
    if (!actor.employeeId) {
      throw new BadRequestException({
        code: 'EMPLOYEE_LINK_REQUIRED',
        message: 'Linked employee record is required for time tracking.',
      });
    }
    return actor.employeeId;
  }

  private async validateProjectAndTask(auth: AuthContext, projectId: string, taskId?: string) {
    const project = await this.projectsService.assertProjectReadAccess(auth, projectId);
    if (taskId) {
      const task = await this.prisma.task.findFirst({ where: { id: taskId, projectId } });
      if (!task) {
        throw new BadRequestException('Task does not belong to the selected project.');
      }
    }
    return project;
  }

  // -------------------------------------------------------------------------
  // Server-Authoritative Timer Engine
  // -------------------------------------------------------------------------

  async getActiveTimer(auth: AuthContext) {
    const employeeId = this.assertEmployeeActor(auth);
    const activeSession = await this.prisma.timeSession.findFirst({
      where: { employeeId, endedAt: null },
      include: {
        workLog: {
          include: {
            project: { select: { id: true, projectCode: true, name: true } },
            task: { select: { id: true, taskCode: true, title: true } },
          },
        },
      },
    });

    return {
      activeSession,
      serverNow: new Date().toISOString(),
    };
  }

  async startTimer(auth: AuthContext, dto: StartTimerDto) {
    const employeeId = this.assertEmployeeActor(auth);
    const project = await this.validateProjectAndTask(auth, dto.projectId, dto.taskId);

    const existingOpen = await this.prisma.timeSession.findFirst({
      where: { employeeId, endedAt: null },
    });
    if (existingOpen) {
      throw new ConflictException({
        code: 'TIMER_ALREADY_RUNNING',
        message: 'Another timer is already running. Pause or stop it before starting a new one.',
      });
    }

    const now = new Date();
    const workDate = new Date(toIstDateString(now));

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const workLog = await tx.workLog.create({
          data: {
            employeeId,
            projectId: dto.projectId,
            taskId: dto.taskId ?? null,
            workDate,
            activityType: dto.activityType.trim().toUpperCase(),
            description: dto.description.trim(),
            isBillable: dto.isBillable ?? project.isBillableDefault,
            entryMode: WorkLogEntryMode.TIMER,
            status: WorkLogStatus.IN_PROGRESS,
            totalSeconds: 0,
          },
        });

        const session = await tx.timeSession.create({
          data: {
            workLogId: workLog.id,
            employeeId,
            startedAt: now,
            endedAt: null,
            source: 'TIMER',
          },
        });

        return { workLog, session, serverNow: now.toISOString() };
      });
      return result;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({
          code: 'TIMER_ALREADY_RUNNING',
          message: 'Another timer is already running.',
        });
      }
      throw err;
    }
  }

  async pauseTimer(auth: AuthContext) {
    const employeeId = this.assertEmployeeActor(auth);
    const active = await this.prisma.timeSession.findFirst({
      where: { employeeId, endedAt: null },
      include: { workLog: true },
    });
    if (!active) {
      throw new BadRequestException({
        code: 'NO_ACTIVE_TIMER',
        message: 'No running timer found to pause.',
      });
    }

    const now = new Date();
    const elapsedSeconds = Math.max(
      0,
      Math.floor((now.getTime() - active.startedAt.getTime()) / 1000),
    );

    return this.prisma.$transaction(async (tx) => {
      const session = await tx.timeSession.update({
        where: { id: active.id },
        data: { endedAt: now, durationSeconds: elapsedSeconds },
      });

      const workLog = await tx.workLog.update({
        where: { id: active.workLogId },
        data: {
          totalSeconds: { increment: elapsedSeconds },
          status: WorkLogStatus.IN_PROGRESS,
        },
      });

      return { session, workLog, serverNow: now.toISOString() };
    });
  }

  async resumeTimer(auth: AuthContext, workLogId: string) {
    const employeeId = this.assertEmployeeActor(auth);

    const existingOpen = await this.prisma.timeSession.findFirst({
      where: { employeeId, endedAt: null },
    });
    if (existingOpen) {
      throw new ConflictException({
        code: 'TIMER_ALREADY_RUNNING',
        message: 'Pause or stop the current timer before resuming another work log.',
      });
    }

    const workLog = await this.prisma.workLog.findUnique({ where: { id: workLogId } });
    if (!workLog || workLog.employeeId !== employeeId) {
      throw new NotFoundException('Work log not found.');
    }
    if (!EDITABLE_WORKLOG_STATUSES.has(workLog.status)) {
      throw new ForbiddenException({
        code: 'WORKLOG_LOCKED',
        message: 'Submitted or approved work logs cannot be resumed.',
      });
    }

    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      await tx.workLog.update({
        where: { id: workLog.id },
        data: { status: WorkLogStatus.IN_PROGRESS },
      });

      const session = await tx.timeSession.create({
        data: {
          workLogId: workLog.id,
          employeeId,
          startedAt: now,
          endedAt: null,
          source: 'TIMER',
        },
      });

      return { workLog, session, serverNow: now.toISOString() };
    });
  }

  async stopTimer(auth: AuthContext, workLogId?: string) {
    const employeeId = this.assertEmployeeActor(auth);
    const active = await this.prisma.timeSession.findFirst({
      where: { employeeId, endedAt: null },
    });

    const now = new Date();

    if (active) {
      const elapsedSeconds = Math.max(
        0,
        Math.floor((now.getTime() - active.startedAt.getTime()) / 1000),
      );
      return this.prisma.$transaction(async (tx) => {
        const session = await tx.timeSession.update({
          where: { id: active.id },
          data: { endedAt: now, durationSeconds: elapsedSeconds },
        });
        const workLog = await tx.workLog.update({
          where: { id: active.workLogId },
          data: {
            totalSeconds: { increment: elapsedSeconds },
            status: WorkLogStatus.COMPLETED,
          },
        });
        return { session, workLog, serverNow: now.toISOString() };
      });
    }

    if (workLogId) {
      const wl = await this.prisma.workLog.findUnique({ where: { id: workLogId } });
      if (!wl || wl.employeeId !== employeeId) {
        throw new NotFoundException('Work log not found.');
      }
      if (!EDITABLE_WORKLOG_STATUSES.has(wl.status)) {
        throw new ForbiddenException('Work log is locked.');
      }
      const workLog = await this.prisma.workLog.update({
        where: { id: workLogId },
        data: { status: WorkLogStatus.COMPLETED },
      });
      return { session: null, workLog, serverNow: now.toISOString() };
    }

    throw new BadRequestException({
      code: 'NO_ACTIVE_TIMER',
      message: 'No active timer running.',
    });
  }

  // -------------------------------------------------------------------------
  // Work Logs & Weekly Timesheet Submission
  // -------------------------------------------------------------------------

  async createManualWorkLog(auth: AuthContext, dto: CreateManualWorkLogDto) {
    const employeeId = this.assertEmployeeActor(auth);
    const project = await this.validateProjectAndTask(auth, dto.projectId, dto.taskId);

    const workDate = new Date(dto.workDate.slice(0, 10));
    const now = new Date();
    const startedAt = new Date(now.getTime() - dto.durationSeconds * 1000);

    return this.prisma.$transaction(async (tx) => {
      const workLog = await tx.workLog.create({
        data: {
          employeeId,
          projectId: dto.projectId,
          taskId: dto.taskId ?? null,
          workDate,
          activityType: dto.activityType.trim().toUpperCase(),
          description: dto.description.trim(),
          comments: dto.comments?.trim() ?? null,
          isBillable: dto.isBillable ?? project.isBillableDefault,
          entryMode: WorkLogEntryMode.MANUAL,
          status: WorkLogStatus.COMPLETED,
          totalSeconds: dto.durationSeconds,
        },
        include: {
          project: { select: { id: true, projectCode: true, name: true } },
          task: { select: { id: true, taskCode: true, title: true } },
        },
      });

      await tx.timeSession.create({
        data: {
          workLogId: workLog.id,
          employeeId,
          startedAt,
          endedAt: now,
          durationSeconds: dto.durationSeconds,
          source: 'MANUAL',
        },
      });

      return workLog;
    });
  }

  async updateWorkLog(auth: AuthContext, id: string, dto: UpdateWorkLogDto) {
    const employeeId = this.assertEmployeeActor(auth);
    const workLog = await this.prisma.workLog.findUnique({ where: { id } });
    if (!workLog) throw new NotFoundException('Work log not found.');
    if (workLog.employeeId !== employeeId) {
      throw new ForbiddenException('You can only edit your own work logs.');
    }
    if (!EDITABLE_WORKLOG_STATUSES.has(workLog.status)) {
      throw new ForbiddenException({
        code: 'WORKLOG_LOCKED',
        message: 'Submitted, approved, or locked work logs cannot be edited directly.',
      });
    }

    return this.prisma.workLog.update({
      where: { id },
      data: {
        ...(dto.activityType !== undefined
          ? { activityType: dto.activityType.trim().toUpperCase() }
          : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.comments !== undefined ? { comments: dto.comments } : {}),
        ...(dto.isBillable !== undefined ? { isBillable: dto.isBillable } : {}),
        ...(dto.durationSeconds !== undefined && workLog.entryMode === WorkLogEntryMode.MANUAL
          ? { totalSeconds: dto.durationSeconds }
          : {}),
      },
    });
  }

  async deleteWorkLog(auth: AuthContext, id: string) {
    const employeeId = this.assertEmployeeActor(auth);
    const workLog = await this.prisma.workLog.findUnique({ where: { id } });
    if (!workLog) throw new NotFoundException('Work log not found.');
    if (workLog.employeeId !== employeeId) {
      throw new ForbiddenException('You can only delete your own work logs.');
    }
    if (!EDITABLE_WORKLOG_STATUSES.has(workLog.status)) {
      throw new ForbiddenException({
        code: 'WORKLOG_LOCKED',
        message: 'Submitted, approved, or locked work logs cannot be deleted.',
      });
    }
    await this.prisma.workLog.delete({ where: { id } });
    return { deleted: true };
  }

  async getWeeklyTimesheet(auth: AuthContext, query: WeeklyTimesheetQueryDto) {
    const callerEmpId = this.assertEmployeeActor(auth);
    const targetEmpId = query.employeeId ?? callerEmpId;

    if (targetEmpId !== callerEmpId) {
      const canReadAll = auth.permissions.includes(PERMISSIONS.WORKLOGS_READ_ALL);
      const canReadTeam = auth.permissions.includes(PERMISSIONS.WORKLOGS_READ_TEAM);
      if (!canReadAll && !canReadTeam) {
        throw new ForbiddenException('You cannot access other employees’ timesheets.');
      }
    }

    const { weekStartDate, weekEndDate } = query.weekStartDate
      ? getIstWeekRange(new Date(`${query.weekStartDate.slice(0, 10)}T06:00:00.000Z`))
      : getIstWeekRange(new Date());

    const start = new Date(weekStartDate);
    const end = new Date(weekEndDate);

    const [submission, workLogs] = await Promise.all([
      this.prisma.timesheetSubmission.findUnique({
        where: { employeeId_weekStartDate: { employeeId: targetEmpId, weekStartDate: start } },
        include: {
          approvals: {
            orderBy: { createdAt: 'desc' },
            include: {
              assignedApprover: { select: { id: true, fullName: true } },
              decidedBy: { select: { id: true, fullName: true } },
            },
          },
        },
      }),
      this.prisma.workLog.findMany({
        where: {
          employeeId: targetEmpId,
          workDate: { gte: start, lte: end },
        },
        orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }],
        include: {
          project: { select: { id: true, projectCode: true, name: true, projectManagerId: true } },
          task: { select: { id: true, taskCode: true, title: true } },
          timeSessions: { orderBy: { startedAt: 'asc' } },
        },
      }),
    ]);

    const totalSeconds = workLogs.reduce((sum, w) => sum + w.totalSeconds, 0);
    const billableSeconds = workLogs
      .filter((w) => w.isBillable)
      .reduce((sum, w) => sum + w.totalSeconds, 0);

    return {
      employeeId: targetEmpId,
      weekStartDate,
      weekEndDate,
      totalSeconds,
      billableSeconds,
      submission,
      workLogs,
    };
  }

  async listTeamSubmissions(auth: AuthContext) {
    const canReadAll = auth.permissions.includes(PERMISSIONS.WORKLOGS_READ_ALL);
    const canReadTeam = auth.permissions.includes(PERMISSIONS.WORKLOGS_READ_TEAM);
    if (!canReadAll && !canReadTeam) {
      throw new ForbiddenException('Team timesheet visibility required.');
    }

    const where: Prisma.TimesheetSubmissionWhereInput = canReadAll
      ? {}
      : auth.employeeId
        ? {
            workLogs: {
              some: {
                project: { projectManagerId: auth.employeeId },
              },
            },
          }
        : { id: '00000000-0000-0000-0000-000000000000' };

    return this.prisma.timesheetSubmission.findMany({
      where,
      orderBy: [{ weekStartDate: 'desc' }, { updatedAt: 'desc' }],
      take: 50,
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        approvals: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            assignedApprover: { select: { id: true, fullName: true } },
          },
        },
      },
    });
  }

  async submitWeeklyTimesheet(auth: AuthContext, weekStartDateInput?: string) {
    const employeeId = this.assertEmployeeActor(auth);

    const running = await this.prisma.timeSession.findFirst({
      where: { employeeId, endedAt: null },
    });
    if (running) {
      throw new ConflictException({
        code: 'TIMER_RUNNING_ON_SUBMIT',
        message: 'Stop your active timer before submitting the weekly timesheet.',
      });
    }

    const { weekStartDate, weekEndDate } = weekStartDateInput
      ? getIstWeekRange(new Date(`${weekStartDateInput.slice(0, 10)}T06:00:00.000Z`))
      : getIstWeekRange(new Date());

    const start = new Date(weekStartDate);
    const end = new Date(weekEndDate);

    const existingSub = await this.prisma.timesheetSubmission.findUnique({
      where: { employeeId_weekStartDate: { employeeId, weekStartDate: start } },
    });
    if (
      existingSub &&
      (existingSub.status === TimesheetStatus.SUBMITTED ||
        existingSub.status === TimesheetStatus.APPROVED ||
        existingSub.status === TimesheetStatus.LOCKED)
    ) {
      throw new ConflictException({
        code: 'TIMESHEET_ALREADY_SUBMITTED',
        message: `Weekly timesheet is already ${existingSub.status}.`,
      });
    }

    const workLogs = await this.prisma.workLog.findMany({
      where: { employeeId, workDate: { gte: start, lte: end } },
      include: { project: { select: { id: true, projectManagerId: true } } },
    });

    if (workLogs.length === 0) {
      throw new BadRequestException('Cannot submit an empty week with zero work logs.');
    }
    if (workLogs.some((w) => w.status === WorkLogStatus.IN_PROGRESS)) {
      throw new BadRequestException(
        'Complete or pause all IN_PROGRESS work logs before submitting.',
      );
    }

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { reportingManagerId: true },
    });

    const uniquePmIds = Array.from(new Set(workLogs.map((w) => w.project.projectManagerId)));
    const preferredReviewerId =
      uniquePmIds.length === 1
        ? uniquePmIds[0]!
        : (employee?.reportingManagerId ?? uniquePmIds[0] ?? null);

    const totalSeconds = workLogs.reduce((sum, w) => sum + w.totalSeconds, 0);
    const billableSeconds = workLogs
      .filter((w) => w.isBillable)
      .reduce((sum, w) => sum + w.totalSeconds, 0);

    const now = new Date();

    const submission = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.timesheetSubmission.upsert({
        where: { employeeId_weekStartDate: { employeeId, weekStartDate: start } },
        create: {
          employeeId,
          weekStartDate: start,
          weekEndDate: end,
          totalSeconds,
          billableSeconds,
          status: TimesheetStatus.SUBMITTED,
          submittedAt: now,
        },
        update: {
          totalSeconds,
          billableSeconds,
          status: TimesheetStatus.SUBMITTED,
          submittedAt: now,
          reviewerComment: null,
        },
      });

      await tx.workLog.updateMany({
        where: { id: { in: workLogs.map((w) => w.id) } },
        data: { timesheetSubmissionId: sub.id, status: WorkLogStatus.SUBMITTED },
      });

      await tx.approval.updateMany({
        where: { timesheetSubmissionId: sub.id, decision: ApprovalStatus.PENDING },
        data: { decision: ApprovalStatus.SUPERSEDED },
      });

      const approverId = await this.approvalsService.resolveApproverEmployeeId(tx, {
        requesterEmployeeId: employeeId,
        preferredReviewerId,
        fallbackRoles: [RoleCode.PROJECT_MANAGER, RoleCode.HR_ADMIN, RoleCode.SUPER_ADMIN],
      });

      await this.approvalsService.createApprovalRecord(tx, {
        entityType: ApprovalEntityType.WEEKLY_TIMESHEET,
        requesterEmployeeId: employeeId,
        assignedApproverId: approverId,
        timesheetSubmissionId: sub.id,
      });

      return sub;
    });

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'TIMESHEET_SUBMITTED',
      entityType: 'TimesheetSubmission',
      entityId: submission.id,
      afterState: { weekStartDate, totalSeconds },
    });

    return submission;
  }

  async requestCorrection(
    auth: AuthContext,
    submissionId: string,
    dto: RequestTimesheetCorrectionDto,
  ) {
    const employeeId = this.assertEmployeeActor(auth);
    const submission = await this.prisma.timesheetSubmission.findUnique({
      where: { id: submissionId },
    });
    if (!submission || submission.employeeId !== employeeId) {
      throw new NotFoundException('Timesheet submission not found.');
    }
    if (
      submission.status !== TimesheetStatus.APPROVED &&
      submission.status !== TimesheetStatus.LOCKED
    ) {
      throw new BadRequestException(
        'Correction requests are only needed for approved/locked timesheets.',
      );
    }

    const workLog = await this.prisma.workLog.findFirst({
      where: { id: dto.workLogId, timesheetSubmissionId: submissionId },
      include: { project: { select: { projectManagerId: true } } },
    });
    if (!workLog) throw new NotFoundException('Work log not part of this submission.');

    return this.prisma.$transaction(async (tx) => {
      const correction = await tx.correctionRequest.create({
        data: {
          correctionType: CorrectionType.TIMESHEET_CORRECTION,
          employeeId,
          requestedById: employeeId,
          timesheetSubmissionId: submissionId,
          workLogId: workLog.id,
          originalPayload: {
            totalSeconds: workLog.totalSeconds,
            description: workLog.description,
            isBillable: workLog.isBillable,
          },
          proposedPayload: {
            ...(dto.proposedTotalSeconds !== undefined
              ? { totalSeconds: dto.proposedTotalSeconds }
              : {}),
            ...(dto.proposedDescription !== undefined
              ? { description: dto.proposedDescription }
              : {}),
            ...(dto.proposedIsBillable !== undefined ? { isBillable: dto.proposedIsBillable } : {}),
          },
          reason: dto.reason.trim(),
        },
      });

      const approverId = await this.approvalsService.resolveApproverEmployeeId(tx, {
        requesterEmployeeId: employeeId,
        preferredReviewerId: workLog.project.projectManagerId,
        fallbackRoles: [RoleCode.HR_ADMIN, RoleCode.SUPER_ADMIN],
      });

      await this.approvalsService.createApprovalRecord(tx, {
        entityType: ApprovalEntityType.TIMESHEET_CORRECTION,
        requesterEmployeeId: employeeId,
        assignedApproverId: approverId,
        correctionRequestId: correction.id,
      });

      return correction;
    });
  }
}
