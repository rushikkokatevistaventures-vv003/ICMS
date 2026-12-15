import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalEntityType,
  ApprovalStatus,
  AttendanceStatus,
  CorrectionType,
  EmploymentStatus,
  LeaveRequestStatus,
  PERMISSIONS,
  RoleCode,
  TimesheetStatus,
  UserStatus,
  WorkLogStatus,
} from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { calculateAttendanceDurations } from '../attendance/attendance-math.util';
import { NotificationsService } from '../notifications/notifications.service';
import { ApprovalInboxQueryDto } from './dto/approvals.dto';

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Resolves a non-self authorized reviewer. If the primary designated reviewer is
   * absent or equals the requester (e.g., manager/HR submitting their own request),
   * falls back through authorized roles in priority order.
   */
  async resolveApproverEmployeeId(
    tx: Prisma.TransactionClient,
    params: {
      requesterEmployeeId: string;
      preferredReviewerId?: string | null;
      fallbackRoles: RoleCode[];
    },
  ): Promise<string> {
    if (params.preferredReviewerId && params.preferredReviewerId !== params.requesterEmployeeId) {
      const preferred = await tx.employee.findFirst({
        where: {
          id: params.preferredReviewerId,
          employmentStatus: { in: [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE] },
        },
        select: { id: true },
      });
      if (preferred) {
        return preferred.id;
      }
    }

    for (const roleCode of params.fallbackRoles) {
      const candidate = await tx.employee.findFirst({
        where: {
          id: { not: params.requesterEmployeeId },
          employmentStatus: { in: [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE] },
          user: {
            status: UserStatus.ACTIVE,
            userRoles: { some: { role: { code: roleCode } } },
          },
        },
        orderBy: { employeeCode: 'asc' },
        select: { id: true },
      });
      if (candidate) {
        return candidate.id;
      }
    }

    throw new BadRequestException({
      code: 'NO_ALTERNATE_APPROVER_AVAILABLE',
      message: 'No alternate authorized non-self reviewer is available to route this request.',
    });
  }

  async createApprovalRecord(
    tx: Prisma.TransactionClient,
    input: {
      entityType: ApprovalEntityType;
      requesterEmployeeId: string;
      assignedApproverId: string;
      timesheetSubmissionId?: string;
      leaveRequestId?: string;
      correctionRequestId?: string;
    },
  ) {
    if (input.requesterEmployeeId === input.assignedApproverId) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_FORBIDDEN',
        message: 'Self-approval is strictly prohibited.',
      });
    }

    const created = await tx.approval.create({
      data: {
        entityType: input.entityType,
        requesterEmployeeId: input.requesterEmployeeId,
        assignedApproverId: input.assignedApproverId,
        timesheetSubmissionId: input.timesheetSubmissionId ?? null,
        leaveRequestId: input.leaveRequestId ?? null,
        correctionRequestId: input.correctionRequestId ?? null,
        decision: ApprovalStatus.PENDING,
      },
    });

    const approverEmp = await tx.employee.findUnique({
      where: { id: input.assignedApproverId },
      select: { userId: true },
    });
    if (approverEmp?.userId) {
      await tx.notification.create({
        data: {
          recipientUserId: approverEmp.userId,
          type: 'APPROVAL_REQUIRED',
          title: `Approval Required: ${input.entityType}`,
          message: 'A new request has been routed to your approval inbox.',
          linkPath: '/time/approvals',
        },
      });
    }

    return created;
  }

  async listInbox(auth: AuthContext, query: ApprovalInboxQueryDto) {
    if (!auth.employeeId) return [];

    const isSuperAdmin = auth.roles.includes(RoleCode.SUPER_ADMIN);
    return this.prisma.approval.findMany({
      where: {
        decision: ApprovalStatus.PENDING,
        ...(query.entityType ? { entityType: query.entityType } : {}),
        ...(isSuperAdmin
          ? { requesterEmployeeId: { not: auth.employeeId } }
          : { assignedApproverId: auth.employeeId }),
      },
      orderBy: { createdAt: 'asc' },
      include: {
        requesterEmployee: { select: { id: true, employeeCode: true, fullName: true } },
        assignedApprover: { select: { id: true, employeeCode: true, fullName: true } },
        timesheetSubmission: {
          include: {
            workLogs: {
              include: { project: { select: { projectCode: true, name: true } } },
            },
          },
        },
        leaveRequest: {
          include: { leaveType: { select: { code: true, name: true } } },
        },
        correctionRequest: true,
      },
    });
  }

  async listHistory(auth: AuthContext) {
    const canSeeAll =
      auth.roles.includes(RoleCode.SUPER_ADMIN) || auth.roles.includes(RoleCode.HR_ADMIN);

    return this.prisma.approval.findMany({
      where: canSeeAll
        ? {}
        : auth.employeeId
          ? {
              OR: [
                { requesterEmployeeId: auth.employeeId },
                { assignedApproverId: auth.employeeId },
                { decidedById: auth.employeeId },
              ],
            }
          : { id: '00000000-0000-0000-0000-000000000000' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        requesterEmployee: { select: { id: true, employeeCode: true, fullName: true } },
        assignedApprover: { select: { id: true, employeeCode: true, fullName: true } },
        decidedBy: { select: { id: true, employeeCode: true, fullName: true } },
      },
    });
  }

  private assertCanActOnApproval(
    auth: AuthContext,
    approval: {
      decision: string;
      requesterEmployeeId: string;
      assignedApproverId: string;
    },
  ): string {
    if (!auth.employeeId) {
      throw new BadRequestException('Linked employee record required to decide approvals.');
    }
    if (approval.decision !== ApprovalStatus.PENDING) {
      throw new BadRequestException('This approval has already been processed.');
    }
    if (approval.requesterEmployeeId === auth.employeeId) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_FORBIDDEN',
        message: 'Users cannot approve or reject their own requests.',
      });
    }
    const isSuperAdmin = auth.roles.includes(RoleCode.SUPER_ADMIN);
    if (approval.assignedApproverId !== auth.employeeId && !isSuperAdmin) {
      throw new ForbiddenException({
        code: 'APPROVAL_NOT_ASSIGNED',
        message: 'You are not the assigned reviewer for this approval.',
      });
    }
    return auth.employeeId;
  }

  async approve(auth: AuthContext, approvalId: string, comment?: string) {
    const approval = await this.prisma.approval.findUnique({
      where: { id: approvalId },
      include: {
        correctionRequest: true,
        requesterEmployee: { select: { userId: true } },
      },
    });
    if (!approval) throw new NotFoundException('Approval record not found.');

    const deciderEmpId = this.assertCanActOnApproval(auth, approval);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.approval.update({
        where: { id: approvalId },
        data: {
          decision: ApprovalStatus.APPROVED,
          decidedById: deciderEmpId,
          comment: comment?.trim() ?? null,
          decidedAt: now,
        },
      });

      if (
        approval.entityType === ApprovalEntityType.WEEKLY_TIMESHEET &&
        approval.timesheetSubmissionId
      ) {
        await tx.timesheetSubmission.update({
          where: { id: approval.timesheetSubmissionId },
          data: {
            status: TimesheetStatus.LOCKED,
            lockedAt: now,
            reviewerComment: comment?.trim() ?? null,
          },
        });
        await tx.workLog.updateMany({
          where: { timesheetSubmissionId: approval.timesheetSubmissionId },
          data: { status: WorkLogStatus.LOCKED },
        });
      } else if (
        approval.entityType === ApprovalEntityType.LEAVE_REQUEST &&
        approval.leaveRequestId
      ) {
        await tx.leaveRequest.update({
          where: { id: approval.leaveRequestId },
          data: { status: LeaveRequestStatus.APPROVED },
        });
      } else if (approval.correctionRequest) {
        await this.applyApprovedCorrection(tx, approval.correctionRequest);
      }
    });

    if (approval.requesterEmployee.userId) {
      await this.notifications.createNotification({
        recipientUserId: approval.requesterEmployee.userId,
        type: 'APPROVAL_DECISION',
        title: `${approval.entityType} Approved`,
        message: comment?.trim()
          ? `Approved with comment: ${comment.trim()}`
          : 'Your request has been approved.',
        linkPath: '/time',
      });
    }

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'APPROVAL_APPROVED',
      entityType: approval.entityType,
      entityId: approvalId,
      afterState: { comment: comment ?? null },
    });

    return { id: approvalId, decision: ApprovalStatus.APPROVED };
  }

  private async applyApprovedCorrection(
    tx: Prisma.TransactionClient,
    correction: {
      id: string;
      correctionType: string;
      attendanceRecordId: string | null;
      timesheetSubmissionId: string | null;
      workLogId: string | null;
      proposedPayload: Prisma.JsonValue;
    },
  ) {
    await tx.correctionRequest.update({
      where: { id: correction.id },
      data: { status: ApprovalStatus.APPROVED },
    });

    const proposed = correction.proposedPayload as Record<string, unknown>;

    if (
      correction.correctionType === CorrectionType.ATTENDANCE_CORRECTION &&
      correction.attendanceRecordId
    ) {
      const record = await tx.attendanceRecord.findUnique({
        where: { id: correction.attendanceRecordId },
        include: { sessions: { include: { breakSessions: true }, orderBy: { createdAt: 'asc' } } },
      });
      if (!record || record.sessions.length === 0) return;

      const targetSession = record.sessions[0]!;
      const nextCheckIn = proposed.checkInAt
        ? new Date(String(proposed.checkInAt))
        : targetSession.effectiveCheckInAt;
      const nextCheckOut = proposed.checkOutAt
        ? new Date(String(proposed.checkOutAt))
        : targetSession.effectiveCheckOutAt;

      await tx.attendanceSession.update({
        where: { id: targetSession.id },
        data: {
          effectiveCheckInAt: nextCheckIn,
          effectiveCheckOutAt: nextCheckOut,
          isCorrected: true,
        },
      });

      const updatedSessions = record.sessions.map((s, idx) =>
        idx === 0
          ? { ...s, effectiveCheckInAt: nextCheckIn, effectiveCheckOutAt: nextCheckOut }
          : s,
      );
      const durations = calculateAttendanceDurations(updatedSessions);

      await tx.attendanceRecord.update({
        where: { id: record.id },
        data: {
          status: AttendanceStatus.CORRECTED,
          isIncomplete: nextCheckOut === null,
          totalOfficeSeconds: durations.totalOfficeSeconds,
          totalBreakSeconds: durations.totalBreakSeconds,
          netOfficeSeconds: durations.netOfficeSeconds,
        },
      });
    } else if (
      correction.correctionType === CorrectionType.TIMESHEET_CORRECTION &&
      correction.workLogId
    ) {
      const nextSeconds =
        typeof proposed.totalSeconds === 'number'
          ? Math.max(0, Math.floor(proposed.totalSeconds))
          : undefined;

      await tx.workLog.update({
        where: { id: correction.workLogId },
        data: {
          ...(nextSeconds !== undefined ? { totalSeconds: nextSeconds } : {}),
          ...(typeof proposed.description === 'string'
            ? { description: proposed.description }
            : {}),
          ...(typeof proposed.isBillable === 'boolean' ? { isBillable: proposed.isBillable } : {}),
        },
      });

      if (correction.timesheetSubmissionId) {
        const logs = await tx.workLog.findMany({
          where: { timesheetSubmissionId: correction.timesheetSubmissionId },
        });
        const totalSeconds = logs.reduce((acc, l) => acc + l.totalSeconds, 0);
        const billableSeconds = logs
          .filter((l) => l.isBillable)
          .reduce((acc, l) => acc + l.totalSeconds, 0);
        await tx.timesheetSubmission.update({
          where: { id: correction.timesheetSubmissionId },
          data: { totalSeconds, billableSeconds },
        });
      }
    }
  }

  async reject(auth: AuthContext, approvalId: string, comment: string) {
    const cleanComment = comment.trim();
    if (!cleanComment) {
      throw new BadRequestException({
        code: 'REJECTION_COMMENT_REQUIRED',
        message: 'A review comment is mandatory when rejecting.',
      });
    }

    const approval = await this.prisma.approval.findUnique({
      where: { id: approvalId },
      include: {
        requesterEmployee: { select: { userId: true } },
      },
    });
    if (!approval) throw new NotFoundException('Approval record not found.');

    const deciderEmpId = this.assertCanActOnApproval(auth, approval);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.approval.update({
        where: { id: approvalId },
        data: {
          decision: ApprovalStatus.REJECTED,
          decidedById: deciderEmpId,
          comment: cleanComment,
          decidedAt: now,
        },
      });

      if (
        approval.entityType === ApprovalEntityType.WEEKLY_TIMESHEET &&
        approval.timesheetSubmissionId
      ) {
        await tx.timesheetSubmission.update({
          where: { id: approval.timesheetSubmissionId },
          data: {
            status: TimesheetStatus.REJECTED,
            reviewerComment: cleanComment,
          },
        });
        await tx.workLog.updateMany({
          where: { timesheetSubmissionId: approval.timesheetSubmissionId },
          data: { status: WorkLogStatus.REJECTED },
        });
      } else if (
        approval.entityType === ApprovalEntityType.LEAVE_REQUEST &&
        approval.leaveRequestId
      ) {
        await tx.leaveRequest.update({
          where: { id: approval.leaveRequestId },
          data: {
            status: LeaveRequestStatus.REJECTED,
            rejectionComment: cleanComment,
          },
        });
      } else if (approval.correctionRequestId) {
        await tx.correctionRequest.update({
          where: { id: approval.correctionRequestId },
          data: { status: ApprovalStatus.REJECTED },
        });
      }
    });

    if (approval.requesterEmployee.userId) {
      await this.notifications.createNotification({
        recipientUserId: approval.requesterEmployee.userId,
        type: 'APPROVAL_DECISION',
        title: `${approval.entityType} Rejected`,
        message: `Rejected: ${cleanComment}`,
        linkPath: '/time',
      });
    }

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'APPROVAL_REJECTED',
      entityType: approval.entityType,
      entityId: approvalId,
      afterState: { comment: cleanComment },
    });

    return { id: approvalId, decision: ApprovalStatus.REJECTED };
  }

  hasApprovalActPermission(auth: AuthContext): boolean {
    return auth.permissions.includes(PERMISSIONS.APPROVALS_ACT);
  }
}
