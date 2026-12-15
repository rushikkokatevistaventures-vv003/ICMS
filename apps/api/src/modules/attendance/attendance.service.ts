import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalEntityType,
  AttendanceStatus,
  CorrectionType,
  PERMISSIONS,
  RoleCode,
  toIstDateString,
} from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { calculateAttendanceDurations } from './attendance-math.util';
import { AttendanceRecordsQueryDto, RequestAttendanceCorrectionDto } from './dto/attendance.dto';

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvalsService: ApprovalsService,
    private readonly audit: AuditService,
  ) {}

  private assertEmployeeActor(actor: AuthContext): string {
    if (!actor.employeeId) {
      throw new BadRequestException({
        code: 'EMPLOYEE_LINK_REQUIRED',
        message: 'Linked employee record is required for attendance.',
      });
    }
    return actor.employeeId;
  }

  /**
   * Flags any unclosed AttendanceRecords from previous IST dates as incomplete
   * without inventing or modifying check-out timestamps.
   */
  async flagStaleIncompleteRecords(employeeId?: string): Promise<void> {
    const todayIst = new Date(toIstDateString(new Date()));
    await this.prisma.attendanceRecord.updateMany({
      where: {
        ...(employeeId ? { employeeId } : {}),
        attendanceDate: { lt: todayIst },
        isIncomplete: false,
        sessions: {
          some: { effectiveCheckOutAt: null },
        },
      },
      data: {
        isIncomplete: true,
        status: AttendanceStatus.INCOMPLETE,
      },
    });
  }

  async getToday(auth: AuthContext) {
    const employeeId = this.assertEmployeeActor(auth);
    await this.flagStaleIncompleteRecords(employeeId);

    const todayDate = new Date(toIstDateString(new Date()));
    const record = await this.prisma.attendanceRecord.findUnique({
      where: { employeeId_attendanceDate: { employeeId, attendanceDate: todayDate } },
      include: {
        sessions: {
          orderBy: { createdAt: 'asc' },
          include: { breakSessions: { orderBy: { effectiveStartedAt: 'asc' } } },
        },
      },
    });

    return {
      attendanceDate: toIstDateString(new Date()),
      serverNow: new Date().toISOString(),
      record,
    };
  }

  async checkIn(auth: AuthContext) {
    const employeeId = this.assertEmployeeActor(auth);
    await this.flagStaleIncompleteRecords(employeeId);

    const now = new Date();
    const todayDate = new Date(toIstDateString(now));

    const existing = await this.prisma.attendanceRecord.findUnique({
      where: { employeeId_attendanceDate: { employeeId, attendanceDate: todayDate } },
      include: { sessions: true },
    });

    if (existing?.sessions.some((s) => s.effectiveCheckOutAt === null)) {
      throw new ConflictException({
        code: 'ALREADY_CHECKED_IN',
        message: 'You already have an active check-in session today.',
      });
    }

    const record = await this.prisma.$transaction(async (tx) => {
      const rec = await tx.attendanceRecord.upsert({
        where: { employeeId_attendanceDate: { employeeId, attendanceDate: todayDate } },
        create: {
          employeeId,
          attendanceDate: todayDate,
          status: AttendanceStatus.CHECKED_IN,
          isIncomplete: false,
        },
        update: {
          status: AttendanceStatus.CHECKED_IN,
          isIncomplete: false,
        },
      });

      await tx.attendanceSession.create({
        data: {
          attendanceRecordId: rec.id,
          originalCheckInAt: now,
          effectiveCheckInAt: now,
        },
      });

      return tx.attendanceRecord.findUnique({
        where: { id: rec.id },
        include: {
          sessions: { include: { breakSessions: true }, orderBy: { createdAt: 'asc' } },
        },
      });
    });

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'ATTENDANCE_CHECK_IN',
      entityType: 'AttendanceRecord',
      entityId: record?.id ?? null,
    });

    return record;
  }

  async startBreak(auth: AuthContext) {
    const employeeId = this.assertEmployeeActor(auth);
    const todayDate = new Date(toIstDateString(new Date()));

    const record = await this.prisma.attendanceRecord.findUnique({
      where: { employeeId_attendanceDate: { employeeId, attendanceDate: todayDate } },
      include: { sessions: { include: { breakSessions: true }, orderBy: { createdAt: 'desc' } } },
    });

    const openSession = record?.sessions.find((s) => s.effectiveCheckOutAt === null);
    if (!record || !openSession) {
      throw new BadRequestException({
        code: 'NOT_CHECKED_IN',
        message: 'You must check in before starting a break.',
      });
    }
    if (openSession.breakSessions.some((b) => b.effectiveEndedAt === null)) {
      throw new ConflictException({
        code: 'BREAK_ALREADY_ACTIVE',
        message: 'A break is already in progress.',
      });
    }

    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const brk = await tx.breakSession.create({
        data: {
          attendanceSessionId: openSession.id,
          originalStartedAt: now,
          effectiveStartedAt: now,
        },
      });
      await tx.attendanceRecord.update({
        where: { id: record.id },
        data: { status: AttendanceStatus.ON_BREAK },
      });
      return brk;
    });
  }

  async endBreak(auth: AuthContext) {
    const employeeId = this.assertEmployeeActor(auth);
    const todayDate = new Date(toIstDateString(new Date()));

    const record = await this.prisma.attendanceRecord.findUnique({
      where: { employeeId_attendanceDate: { employeeId, attendanceDate: todayDate } },
      include: { sessions: { include: { breakSessions: true } } },
    });

    const openSession = record?.sessions.find((s) => s.effectiveCheckOutAt === null);
    const openBreak = openSession?.breakSessions.find((b) => b.effectiveEndedAt === null);

    if (!record || !openSession || !openBreak) {
      throw new BadRequestException({
        code: 'NO_ACTIVE_BREAK',
        message: 'No active break found to end.',
      });
    }

    const now = new Date();
    const durationSeconds = Math.max(
      0,
      Math.floor((now.getTime() - openBreak.effectiveStartedAt.getTime()) / 1000),
    );

    return this.prisma.$transaction(async (tx) => {
      const brk = await tx.breakSession.update({
        where: { id: openBreak.id },
        data: {
          originalEndedAt: now,
          effectiveEndedAt: now,
          durationSeconds,
        },
      });

      const refreshedSessions = record.sessions.map((s) => ({
        ...s,
        breakSessions: s.breakSessions.map((b) =>
          b.id === openBreak.id ? { ...b, effectiveEndedAt: now } : b,
        ),
      }));
      const durations = calculateAttendanceDurations(refreshedSessions);

      await tx.attendanceRecord.update({
        where: { id: record.id },
        data: {
          status: AttendanceStatus.CHECKED_IN,
          totalBreakSeconds: durations.totalBreakSeconds,
        },
      });

      return brk;
    });
  }

  async checkOut(auth: AuthContext) {
    const employeeId = this.assertEmployeeActor(auth);
    const todayDate = new Date(toIstDateString(new Date()));

    const record = await this.prisma.attendanceRecord.findUnique({
      where: { employeeId_attendanceDate: { employeeId, attendanceDate: todayDate } },
      include: { sessions: { include: { breakSessions: true } } },
    });

    const openSession = record?.sessions.find((s) => s.effectiveCheckOutAt === null);
    if (!record || !openSession) {
      throw new BadRequestException({
        code: 'NOT_CHECKED_IN',
        message: 'No active check-in session found for today.',
      });
    }

    if (openSession.breakSessions.some((b) => b.effectiveEndedAt === null)) {
      throw new BadRequestException({
        code: 'OPEN_BREAK_EXISTS',
        message: 'End your active break before checking out.',
      });
    }

    const now = new Date();

    const updatedRecord = await this.prisma.$transaction(async (tx) => {
      await tx.attendanceSession.update({
        where: { id: openSession.id },
        data: {
          originalCheckOutAt: now,
          effectiveCheckOutAt: now,
        },
      });

      const sessionsForMath = record.sessions.map((s) =>
        s.id === openSession.id ? { ...s, effectiveCheckOutAt: now } : s,
      );
      const durations = calculateAttendanceDurations(sessionsForMath);

      return tx.attendanceRecord.update({
        where: { id: record.id },
        data: {
          status: AttendanceStatus.CHECKED_OUT,
          isIncomplete: false,
          totalOfficeSeconds: durations.totalOfficeSeconds,
          totalBreakSeconds: durations.totalBreakSeconds,
          netOfficeSeconds: durations.netOfficeSeconds,
        },
        include: {
          sessions: { include: { breakSessions: true }, orderBy: { createdAt: 'asc' } },
        },
      });
    });

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'ATTENDANCE_CHECK_OUT',
      entityType: 'AttendanceRecord',
      entityId: record.id,
      afterState: {
        totalOfficeSeconds: updatedRecord.totalOfficeSeconds,
        totalBreakSeconds: updatedRecord.totalBreakSeconds,
        netOfficeSeconds: updatedRecord.netOfficeSeconds,
      },
    });

    return updatedRecord;
  }

  async listRecords(auth: AuthContext, query: AttendanceRecordsQueryDto) {
    const callerEmpId = this.assertEmployeeActor(auth);
    const canReadAll = auth.permissions.includes(PERMISSIONS.ATTENDANCE_READ_ALL);

    await this.flagStaleIncompleteRecords(canReadAll ? query.employeeId : callerEmpId);

    const targetEmployeeId = canReadAll ? query.employeeId : callerEmpId;
    if (!canReadAll && query.employeeId && query.employeeId !== callerEmpId) {
      throw new ForbiddenException('You can only view your own attendance records.');
    }

    const where: Prisma.AttendanceRecordWhereInput = {
      ...(targetEmployeeId ? { employeeId: targetEmployeeId } : {}),
      ...(query.isIncomplete === 'true' ? { isIncomplete: true } : {}),
      ...(query.from || query.to
        ? {
            attendanceDate: {
              ...(query.from ? { gte: new Date(query.from.slice(0, 10)) } : {}),
              ...(query.to ? { lte: new Date(query.to.slice(0, 10)) } : {}),
            },
          }
        : {}),
    };

    return this.prisma.attendanceRecord.findMany({
      where,
      orderBy: { attendanceDate: 'desc' },
      take: 60,
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        sessions: { include: { breakSessions: true }, orderBy: { createdAt: 'asc' } },
      },
    });
  }

  async requestCorrection(
    auth: AuthContext,
    recordId: string,
    dto: RequestAttendanceCorrectionDto,
  ) {
    const callerEmpId = this.assertEmployeeActor(auth);
    const record = await this.prisma.attendanceRecord.findUnique({
      where: { id: recordId },
      include: { sessions: { orderBy: { createdAt: 'asc' } } },
    });
    if (!record) throw new NotFoundException('Attendance record not found.');

    const canCorrectAny = auth.permissions.includes(PERMISSIONS.ATTENDANCE_CORRECT);
    if (record.employeeId !== callerEmpId && !canCorrectAny) {
      throw new ForbiddenException('You can only request corrections for your own attendance.');
    }

    if (!dto.proposedCheckInAt && !dto.proposedCheckOutAt) {
      throw new BadRequestException('Provide proposedCheckInAt and/or proposedCheckOutAt.');
    }

    const firstSession = record.sessions[0] ?? null;

    const correction = await this.prisma.$transaction(async (tx) => {
      const req = await tx.correctionRequest.create({
        data: {
          correctionType: CorrectionType.ATTENDANCE_CORRECTION,
          employeeId: record.employeeId,
          requestedById: callerEmpId,
          attendanceRecordId: record.id,
          originalPayload: {
            checkInAt: firstSession?.originalCheckInAt?.toISOString() ?? null,
            checkOutAt: firstSession?.originalCheckOutAt?.toISOString() ?? null,
          },
          proposedPayload: {
            ...(dto.proposedCheckInAt ? { checkInAt: dto.proposedCheckInAt } : {}),
            ...(dto.proposedCheckOutAt ? { checkOutAt: dto.proposedCheckOutAt } : {}),
          },
          reason: dto.reason.trim(),
        },
      });

      const approverId = await this.approvalsService.resolveApproverEmployeeId(tx, {
        requesterEmployeeId: callerEmpId,
        fallbackRoles: [RoleCode.HR_ADMIN, RoleCode.SUPER_ADMIN],
      });

      await this.approvalsService.createApprovalRecord(tx, {
        entityType: ApprovalEntityType.ATTENDANCE_CORRECTION,
        requesterEmployeeId: callerEmpId,
        assignedApproverId: approverId,
        correctionRequestId: req.id,
      });

      return req;
    });

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'ATTENDANCE_CORRECTION_REQUESTED',
      entityType: 'CorrectionRequest',
      entityId: correction.id,
      afterState: { attendanceRecordId: recordId, reason: dto.reason },
    });

    return correction;
  }
}
