import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AttendanceStatus,
  OFFICE_HOURS_SETTING_KEY,
  formatHhMmTo12Hour,
  getTimeStringInTimezone,
  parseOfficeHoursConfig,
  toDateStringInTimezone,
} from '@icms/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export const OFFICE_END_NOTIFICATION_TYPE = 'ATTENDANCE_OFFICE_END_REMINDER';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async createNotification(input: {
    recipientUserId: string;
    type: string;
    title: string;
    message: string;
    linkPath?: string;
  }): Promise<void> {
    await this.prisma.notification.create({
      data: {
        recipientUserId: input.recipientUserId,
        type: input.type,
        title: input.title,
        message: input.message,
        linkPath: input.linkPath ?? null,
      },
    });
  }

  /**
   * Request-driven reminder only: if office-end reminders are enabled, the user has an open
   * attendance check-in session, and the configured company office end time has passed, ensures
   * at most one in-app reminder exists for that open session. Never alters attendance records.
   */
  async ensureOfficeEndReminderForUser(userId: string, now: Date = new Date()): Promise<boolean> {
    if (!this.prisma.companySetting || !this.prisma.employee || !this.prisma.attendanceRecord) {
      return false;
    }

    const setting = await this.prisma.companySetting.findUnique({
      where: { key: OFFICE_HOURS_SETTING_KEY },
    });
    const officeHours = parseOfficeHoursConfig(setting?.value);
    if (!officeHours.officeEndNotificationsEnabled) {
      return false;
    }

    const currentLocalTime = getTimeStringInTimezone(now, officeHours.timezone);
    if (currentLocalTime < officeHours.officeEndTime) {
      return false;
    }

    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!employee) {
      return false;
    }

    // Single-calendar-day limitation: reminders only inspect the current company-timezone date.
    // Open sessions from a prior date that crossed midnight are left unclosed (`INCOMPLETE`)
    // for HR correction and do not trigger next-day office-end reminders or auto-checkout.
    const todayDate = new Date(toDateStringInTimezone(now, officeHours.timezone));
    const activeRecord = await this.prisma.attendanceRecord.findUnique({
      where: {
        employeeId_attendanceDate: {
          employeeId: employee.id,
          attendanceDate: todayDate,
        },
      },
      include: {
        sessions: {
          where: { effectiveCheckOutAt: null },
          orderBy: { effectiveCheckInAt: 'asc' },
          take: 1,
        },
      },
    });

    const openSession = activeRecord?.sessions[0] ?? null;
    if (
      !activeRecord ||
      !openSession ||
      (activeRecord.status !== AttendanceStatus.CHECKED_IN &&
        activeRecord.status !== AttendanceStatus.ON_BREAK)
    ) {
      return false;
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.notification.findFirst({
            where: {
              recipientUserId: userId,
              type: OFFICE_END_NOTIFICATION_TYPE,
              createdAt: { gte: openSession.effectiveCheckInAt },
            },
            select: { id: true },
          });
          if (existing) {
            return false;
          }

          await tx.notification.create({
            data: {
              recipientUserId: userId,
              type: OFFICE_END_NOTIFICATION_TYPE,
              title: 'Office hours ended — remember to check out',
              message: `Configured office hours ended at ${formatHhMmTo12Hour(officeHours.officeEndTime)} (${officeHours.timezone}) and your attendance is still checked in. Please check out manually when you finish work.`,
              linkPath: '/time/attendance',
            },
          });
          return true;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch {
      return false;
    }
  }

  async listForUser(userId: string) {
    await this.ensureOfficeEndReminderForUser(userId);

    const [items, unreadCount] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where: { recipientUserId: userId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.notification.count({
        where: { recipientUserId: userId, isRead: false },
      }),
    ]);

    return { items, unreadCount };
  }

  async markRead(userId: string, id: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id, recipientUserId: userId },
    });
    if (!existing) throw new NotFoundException('Notification not found.');

    return this.prisma.notification.update({
      where: { id },
      data: { isRead: true, readAt: existing.readAt ?? new Date() },
    });
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.notification.updateMany({
      where: { recipientUserId: userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { updatedCount: res.count };
  }
}
