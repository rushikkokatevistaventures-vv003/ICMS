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
  formatHhMmTo12Hour,
  formatTimeDisplayInTimezone,
  getTimeStringInTimezone,
  toDateStringInTimezone,
} from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { calculateAttendanceDurations } from './attendance-math.util';
import { AttendanceRecordsQueryDto, RequestAttendanceCorrectionDto } from './dto/attendance.dto';
import { OfficeHoursService } from './office-hours.service';

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvalsService: ApprovalsService,
    private readonly audit: AuditService,
    private readonly officeHoursService: OfficeHoursService,
    private readonly notifications: NotificationsService,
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
   * Flags any unclosed AttendanceRecords from previous company-timezone dates as incomplete
   * without inventing or modifying check-out timestamps.
   *
   * Single-calendar-day limitation: ICMS attendance records are keyed per company-timezone
   * calendar date (`employeeId_attendanceDate`) and there is no automatic checkout. Any open
   * session that crosses midnight into the next company-timezone date is marked `INCOMPLETE`
   * here and requires manual HR correction rather than automatic overnight splitting.
   */
  async flagStaleIncompleteRecords(employeeId?: string, timeZone?: string): Promise<void> {
    const tz = timeZone ?? (await this.officeHoursService.getOfficeHours()).timezone;
    const todayLocal = new Date(toDateStringInTimezone(new Date(), tz));
    await this.prisma.attendanceRecord.updateMany({
      where: {
        ...(employeeId ? { employeeId } : {}),
        attendanceDate: { lt: todayLocal },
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
    const officeHours = await this.officeHoursService.getOfficeHours();
    await this.flagStaleIncompleteRecords(employeeId, officeHours.timezone);

    const now = new Date();
    const attendanceDateStr = toDateStringInTimezone(now, officeHours.timezone);
    const todayDate = new Date(attendanceDateStr);
    const record = await this.prisma.attendanceRecord.findUnique({
      where: { employeeId_attendanceDate: { employeeId, attendanceDate: todayDate } },
      include: {
        sessions: {
          orderBy: { createdAt: 'asc' },
          include: { breakSessions: { orderBy: { effectiveStartedAt: 'asc' } } },
        },
      },
    });

    if (
      record &&
      officeHours.officeEndNotificationsEnabled &&
      (record.status === AttendanceStatus.CHECKED_IN ||
        record.status === AttendanceStatus.ON_BREAK) &&
      record.sessions.some((s) => s.effectiveCheckOutAt === null)
    ) {
      await this.notifications.ensureOfficeEndReminderForUser(auth.userId, now);
    }

    return {
      attendanceDate: attendanceDateStr,
      serverNow: now.toISOString(),
      officeHours,
      record,
    };
  }

  async checkIn(auth: AuthContext) {
    const employeeId = this.assertEmployeeActor(auth);
    const officeHours = await this.officeHoursService.getOfficeHours();
    await this.flagStaleIncompleteRecords(employeeId, officeHours.timezone);

    const now = new Date();
    const currentLocalTime = getTimeStringInTimezone(now, officeHours.timezone);
    if (
      officeHours.enforceEarlyCheckInRestriction &&
      currentLocalTime < officeHours.officeStartTime
    ) {
      throw new ForbiddenException({
        code: 'EARLY_CHECK_IN_RESTRICTED',
        message: `Check-in is not available before ${formatHhMmTo12Hour(officeHours.officeStartTime)} (${officeHours.timezone}). Current company time is ${formatTimeDisplayInTimezone(now, officeHours.timezone)}.`,
      });
    }

    const todayDate = new Date(toDateStringInTimezone(now, officeHours.timezone));

    let record;
    try {
      record = await this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.attendanceRecord.findUnique({
            where: { employeeId_attendanceDate: { employeeId, attendanceDate: todayDate } },
            include: { sessions: true },
          });

          if (existing?.sessions.some((s) => s.effectiveCheckOutAt === null)) {
            throw new ConflictException({
              code: 'ALREADY_CHECKED_IN',
              message: 'You already have an active check-in session today.',
            });
          }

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
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') {
        throw new ConflictException({
          code: 'ALREADY_CHECKED_IN',
          message: 'Concurrent check-in detected. Please refresh your attendance status.',
        });
      }
      throw err;
    }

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
    const officeHours = await this.officeHoursService.getOfficeHours();
    const todayDate = new Date(toDateStringInTimezone(new Date(), officeHours.timezone));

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
    const officeHours = await this.officeHoursService.getOfficeHours();
    const todayDate = new Date(toDateStringInTimezone(new Date(), officeHours.timezone));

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
    const officeHours = await this.officeHoursService.getOfficeHours();
    const todayDate = new Date(toDateStringInTimezone(new Date(), officeHours.timezone));
    const now = new Date();

    let updatedRecord;
    try {
      updatedRecord = await this.prisma.$transaction(
        async (tx) => {
          const record = await tx.attendanceRecord.findUnique({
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

          const closed = await tx.attendanceSession.updateMany({
            where: { id: openSession.id, effectiveCheckOutAt: null },
            data: {
              originalCheckOutAt: now,
              effectiveCheckOutAt: now,
            },
          });
          if (closed.count !== 1) {
            throw new ConflictException({
              code: 'CONCURRENT_CHECK_OUT',
              message: 'Attendance session was already checked out.',
            });
          }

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
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') {
        throw new ConflictException({
          code: 'CONCURRENT_CHECK_OUT',
          message: 'Concurrent check-out detected. Please refresh your attendance status.',
        });
      }
      throw err;
    }

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'ATTENDANCE_CHECK_OUT',
      entityType: 'AttendanceRecord',
      entityId: updatedRecord.id,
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
