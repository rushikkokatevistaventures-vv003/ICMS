import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalEntityType,
  ApprovalStatus,
  LeaveDurationType,
  LeaveRequestStatus,
  PERMISSIONS,
  RoleCode,
} from '@icms/shared';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { CreateHolidayDto, CreateLeaveRequestDto, LeaveCalendarQueryDto } from './dto/leave.dto';

@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvalsService: ApprovalsService,
    private readonly audit: AuditService,
  ) {}

  private assertEmployeeActor(actor: AuthContext): string {
    if (!actor.employeeId) {
      throw new BadRequestException({
        code: 'EMPLOYEE_LINK_REQUIRED',
        message: 'Linked employee record is required for leave actions.',
      });
    }
    return actor.employeeId;
  }

  listLeaveTypes() {
    return this.prisma.leaveType.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
    });
  }

  async listRequests(auth: AuthContext) {
    const employeeId = this.assertEmployeeActor(auth);
    const canReadAll = auth.permissions.includes(PERMISSIONS.LEAVE_READ_ALL);

    return this.prisma.leaveRequest.findMany({
      where: canReadAll ? {} : { employeeId },
      orderBy: { createdAt: 'desc' },
      take: 60,
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        leaveType: { select: { id: true, code: true, name: true } },
        approvals: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            assignedApprover: { select: { id: true, fullName: true } },
            decidedBy: { select: { id: true, fullName: true } },
          },
        },
      },
    });
  }

  async createRequest(auth: AuthContext, dto: CreateLeaveRequestDto) {
    const employeeId = this.assertEmployeeActor(auth);
    const leaveType = await this.prisma.leaveType.findUnique({ where: { id: dto.leaveTypeId } });
    if (!leaveType || !leaveType.isActive) {
      throw new NotFoundException('Active leave category not found.');
    }

    const start = new Date(dto.startDate.slice(0, 10));
    const end = new Date(dto.endDate.slice(0, 10));
    if (end < start) {
      throw new BadRequestException('End date cannot be earlier than start date.');
    }

    const durationType = dto.durationType ?? LeaveDurationType.FULL_DAY;
    if (durationType !== LeaveDurationType.FULL_DAY && start.getTime() !== end.getTime()) {
      throw new BadRequestException('Half-day leave must start and end on the same date.');
    }

    const diffDays = Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
    const totalDays = durationType === LeaveDurationType.FULL_DAY ? diffDays : 0.5;

    const created = await this.prisma.$transaction(async (tx) => {
      const req = await tx.leaveRequest.create({
        data: {
          employeeId,
          leaveTypeId: dto.leaveTypeId,
          startDate: start,
          endDate: end,
          durationType,
          totalDays,
          reason: dto.reason.trim(),
          status: LeaveRequestStatus.PENDING,
        },
      });

      const approverId = await this.approvalsService.resolveApproverEmployeeId(tx, {
        requesterEmployeeId: employeeId,
        fallbackRoles: [RoleCode.HR_ADMIN, RoleCode.SUPER_ADMIN],
      });

      await this.approvalsService.createApprovalRecord(tx, {
        entityType: ApprovalEntityType.LEAVE_REQUEST,
        requesterEmployeeId: employeeId,
        assignedApproverId: approverId,
        leaveRequestId: req.id,
      });

      return req;
    });

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'LEAVE_REQUEST_CREATED',
      entityType: 'LeaveRequest',
      entityId: created.id,
      afterState: { startDate: dto.startDate, endDate: dto.endDate, totalDays },
    });

    return created;
  }

  async cancelRequest(auth: AuthContext, id: string, reason?: string) {
    const employeeId = this.assertEmployeeActor(auth);
    const req = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Leave request not found.');

    const isHr = auth.permissions.includes(PERMISSIONS.LEAVE_APPROVE);
    if (req.employeeId !== employeeId && !isHr) {
      throw new ForbiddenException('You can only cancel your own leave requests.');
    }

    if (req.status === LeaveRequestStatus.PENDING) {
      return this.prisma.$transaction(async (tx) => {
        await tx.approval.updateMany({
          where: { leaveRequestId: id, decision: ApprovalStatus.PENDING },
          data: { decision: ApprovalStatus.CANCELLED },
        });
        return tx.leaveRequest.update({
          where: { id },
          data: {
            status: LeaveRequestStatus.CANCELLED,
            cancellationReason: reason?.trim() ?? null,
          },
        });
      });
    }

    if (req.status === LeaveRequestStatus.APPROVED) {
      return this.prisma.leaveRequest.update({
        where: { id },
        data: {
          status: isHr ? LeaveRequestStatus.CANCELLED : LeaveRequestStatus.CANCELLATION_REQUESTED,
          cancellationReason: reason?.trim() ?? null,
        },
      });
    }

    throw new BadRequestException('This leave request cannot be cancelled in its current state.');
  }

  async getLeaveCalendar(auth: AuthContext, query: LeaveCalendarQueryDto) {
    const canSeePrivate = auth.permissions.includes(PERMISSIONS.LEAVE_READ_ALL);

    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        status: LeaveRequestStatus.APPROVED,
        ...(query.from ? { endDate: { gte: new Date(query.from.slice(0, 10)) } } : {}),
        ...(query.to ? { startDate: { lte: new Date(query.to.slice(0, 10)) } } : {}),
      },
      orderBy: { startDate: 'asc' },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        ...(canSeePrivate ? { leaveType: { select: { code: true, name: true } } } : {}),
      },
    });

    // Sanitize private medical/personal reason & leave type for peers
    return leaves.map((l) => ({
      id: l.id,
      employee: l.employee,
      startDate: l.startDate,
      endDate: l.endDate,
      durationType: l.durationType,
      totalDays: l.totalDays,
      ...(canSeePrivate
        ? { leaveType: (l as { leaveType?: unknown }).leaveType, reason: l.reason }
        : {}),
    }));
  }

  listHolidays() {
    return this.prisma.holiday.findMany({
      orderBy: { holidayDate: 'asc' },
    });
  }

  createHoliday(dto: CreateHolidayDto) {
    const d = new Date(dto.holidayDate.slice(0, 10));
    return this.prisma.holiday.create({
      data: {
        holidayDate: d,
        name: dto.name.trim(),
        isOptional: dto.isOptional ?? false,
        year: d.getUTCFullYear(),
      },
    });
  }

  async deleteHoliday(id: string) {
    await this.prisma.holiday.delete({ where: { id } });
    return { deleted: true };
  }
}
