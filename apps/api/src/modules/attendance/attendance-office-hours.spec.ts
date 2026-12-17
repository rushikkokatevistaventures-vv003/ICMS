import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AttendanceStatus, OFFICE_HOURS_SETTING_KEY, RoleCode } from '@icms/shared';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { CryptoService } from '../auth/crypto.service';
import { MfaPolicyService } from '../auth/mfa-policy.service';
import { MailService } from '../mail/mail.service';
import {
  NotificationsService,
  OFFICE_END_NOTIFICATION_TYPE,
} from '../notifications/notifications.service';
import { AttendanceService } from './attendance.service';
import { OfficeHoursService } from './office-hours.service';

describe('Persistent Attendance, Office Hours, Concurrency & Office-End Reminders', () => {
  const empAuth: AuthContext = {
    userId: 'u-emp-1',
    sessionId: 'sess-1',
    email: 'member@company.com',
    authState: 'AUTHENTICATED' as AuthContext['authState'],
    mustChangePassword: false,
    mfaEnabled: false,
    mfaRequiredByRole: false,
    roles: [RoleCode.EMPLOYEE],
    permissions: [],
    employeeId: 'emp-1',
    employeeCode: 'VV-001',
    fullName: 'Member One',
  };

  function setupHarness() {
    const companySettings = new Map<string, unknown>();
    const attendanceRecords = new Map<string, Record<string, unknown>>();
    const attendanceSessions: Array<Record<string, unknown>> = [];
    const notifications: Array<Record<string, unknown>> = [];
    const audits: Array<Record<string, unknown>> = [];
    const sessions = [{ id: 'sess-1', revokedAt: null as Date | null }];

    const getRecWithSessions = (rec: Record<string, unknown> | undefined) => {
      if (!rec) return null;
      return {
        ...rec,
        sessions: attendanceSessions
          .filter((s) => s.attendanceRecordId === rec.id)
          .map((s) => ({ ...s, breakSessions: [] })),
      };
    };

    const keyFor = (empId: string, d: Date) => `${empId}::${d.toISOString().slice(0, 10)}`;

    const prismaMock = {
      companySetting: {
        findUnique: jest.fn(async ({ where }: { where: { key: string } }) =>
          companySettings.has(where.key)
            ? { key: where.key, value: companySettings.get(where.key) }
            : null,
        ),
        upsert: jest.fn(
          async ({
            where,
            create,
            update,
          }: {
            where: { key: string };
            create: { value: unknown };
            update: { value: unknown };
          }) => {
            const val = companySettings.has(where.key) ? update.value : create.value;
            companySettings.set(where.key, val);
            return { key: where.key, value: val };
          },
        ),
      },
      employee: {
        findUnique: jest.fn(async ({ where }: { where: { userId?: string } }) =>
          where.userId === empAuth.userId ? { id: empAuth.employeeId } : null,
        ),
      },
      attendanceRecord: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findUnique: jest.fn(
          async ({
            where,
          }: {
            where: {
              id?: string;
              employeeId_attendanceDate?: { employeeId: string; attendanceDate: Date };
            };
          }) => {
            if (where.id) {
              return getRecWithSessions(
                Array.from(attendanceRecords.values()).find((r) => r.id === where.id),
              );
            }
            if (where.employeeId_attendanceDate) {
              return getRecWithSessions(
                attendanceRecords.get(
                  keyFor(
                    where.employeeId_attendanceDate.employeeId,
                    where.employeeId_attendanceDate.attendanceDate,
                  ),
                ),
              );
            }
            return null;
          },
        ),
        upsert: jest.fn(
          async ({
            where,
            create,
            update,
          }: {
            where: { employeeId_attendanceDate: { employeeId: string; attendanceDate: Date } };
            create: Record<string, unknown>;
            update: Record<string, unknown>;
          }) => {
            const k = keyFor(
              where.employeeId_attendanceDate.employeeId,
              where.employeeId_attendanceDate.attendanceDate,
            );
            const existing = attendanceRecords.get(k);
            const next = existing
              ? { ...existing, ...update }
              : {
                  id: `att-${attendanceRecords.size + 1}`,
                  totalOfficeSeconds: 0,
                  totalBreakSeconds: 0,
                  netOfficeSeconds: 0,
                  ...create,
                };
            attendanceRecords.set(k, next);
            return next;
          },
        ),
        update: jest.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            for (const [k, r] of attendanceRecords.entries()) {
              if (r.id === where.id) {
                const next = { ...r, ...data };
                attendanceRecords.set(k, next);
                return getRecWithSessions(next);
              }
            }
            return null;
          },
        ),
      },
      attendanceSession: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const s = {
            id: `attsess-${attendanceSessions.length + 1}`,
            effectiveCheckOutAt: null,
            originalCheckOutAt: null,
            createdAt: new Date(),
            ...data,
          };
          attendanceSessions.push(s);
          return s;
        }),
        updateMany: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string; effectiveCheckOutAt: null };
            data: Record<string, unknown>;
          }) => {
            const s = attendanceSessions.find(
              (x) => x.id === where.id && x.effectiveCheckOutAt === where.effectiveCheckOutAt,
            );
            if (!s) return { count: 0 };
            Object.assign(s, data);
            return { count: 1 };
          },
        ),
      },
      notification: {
        findFirst: jest.fn(
          async ({
            where,
          }: {
            where: { recipientUserId: string; type: string; createdAt: { gte: Date } };
          }) =>
            notifications.find(
              (n) =>
                n.recipientUserId === where.recipientUserId &&
                n.type === where.type &&
                (n.createdAt as Date).getTime() >= where.createdAt.gte.getTime(),
            ) ?? null,
        ),
        findMany: jest.fn(async ({ where }: { where: { recipientUserId: string } }) =>
          notifications.filter((n) => n.recipientUserId === where.recipientUserId),
        ),
        count: jest.fn(
          async ({ where }: { where: { recipientUserId: string; isRead?: boolean } }) =>
            notifications.filter(
              (n) =>
                n.recipientUserId === where.recipientUserId &&
                (where.isRead === undefined || n.isRead === where.isRead),
            ).length,
        ),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: `notif-${notifications.length + 1}`,
            isRead: false,
            readAt: null,
            createdAt: new Date(),
            ...data,
          };
          notifications.push(row);
          return row;
        }),
      },
      session: {
        update: jest.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const s = sessions.find((x) => x.id === where.id)!;
            Object.assign(s, data);
            return s;
          },
        ),
      },
      auditLog: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          audits.push(data);
          return data;
        }),
      },
      $transaction: jest.fn(async (arg: unknown) => {
        if (typeof arg === 'function') {
          return (arg as (tx: unknown) => Promise<unknown>)(prismaMock);
        }
        return Promise.all(arg as Promise<unknown>[]);
      }),
    } as unknown as PrismaService;

    const audit = new AuditService(prismaMock);
    const officeHoursService = new OfficeHoursService(prismaMock, audit);
    const notificationsService = new NotificationsService(prismaMock);
    const attendanceService = new AttendanceService(
      prismaMock,
      {} as ApprovalsService,
      audit,
      officeHoursService,
      notificationsService,
    );
    const authService = new AuthService(
      prismaMock,
      { get: jest.fn() } as unknown as ConfigService,
      {} as CryptoService,
      audit,
      {} as MailService,
      {} as MfaPolicyService,
    );

    return {
      officeHoursService,
      notificationsService,
      attendanceService,
      authService,
      prismaMock,
      companySettings,
      attendanceRecords,
      attendanceSessions,
      notifications,
      audits,
    };
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  it('validates configurable office hours, audits updates, and enforces early check-in in company timezone', async () => {
    const h = setupHarness();

    await expect(
      h.officeHoursService.updateOfficeHours('u-hr', {
        officeStartTime: '19:00',
        officeEndTime: '10:00',
        timezone: 'Asia/Kolkata',
        enforceEarlyCheckInRestriction: true,
        officeEndNotificationsEnabled: true,
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      h.officeHoursService.updateOfficeHours('u-hr', {
        officeStartTime: '10:00',
        officeEndTime: '19:00',
        timezone: 'Mars/Olympus',
        enforceEarlyCheckInRestriction: true,
        officeEndNotificationsEnabled: true,
      }),
    ).rejects.toThrow(BadRequestException);

    const saved = await h.officeHoursService.updateOfficeHours('u-hr', {
      officeStartTime: '10:00',
      officeEndTime: '19:00',
      timezone: 'Asia/Kolkata',
      enforceEarlyCheckInRestriction: true,
      officeEndNotificationsEnabled: true,
    });
    expect(saved.officeStartTime).toBe('10:00');
    expect(h.audits.some((a) => a.action === 'COMPANY_OFFICE_HOURS_UPDATED')).toBe(true);
    expect(h.companySettings.get(OFFICE_HOURS_SETTING_KEY)).toEqual(saved);

    // 04:15Z is 09:45 Asia/Kolkata (< 10:00 AM) -> blocked when early restriction is enabled
    jest.useFakeTimers().setSystemTime(new Date('2026-12-17T04:15:00.000Z'));
    await expect(h.attendanceService.checkIn(empAuth)).rejects.toThrow(ForbiddenException);

    // 04:30Z is 10:00 Asia/Kolkata -> allowed
    jest.setSystemTime(new Date('2026-12-17T04:30:00.000Z'));
    const rec = await h.attendanceService.checkIn(empAuth);
    expect(rec?.status).toBe(AttendanceStatus.CHECKED_IN);

    // Updating office hours later does not alter existing attendance records
    await h.officeHoursService.updateOfficeHours('u-hr', {
      officeStartTime: '11:00',
      officeEndTime: '20:00',
      timezone: 'America/New_York',
      enforceEarlyCheckInRestriction: false,
      officeEndNotificationsEnabled: false,
    });
    expect(rec?.sessions[0]?.effectiveCheckInAt.toISOString()).toBe('2026-12-17T04:30:00.000Z');
  });

  it('persists check-in across logout & re-login, blocks duplicate/concurrent check-in/out, and deduplicates office-end reminders without auto-checkout', async () => {
    const h = setupHarness();
    await h.officeHoursService.updateOfficeHours('u-hr', {
      officeStartTime: '10:00',
      officeEndTime: '19:00',
      timezone: 'Asia/Kolkata',
      enforceEarlyCheckInRestriction: false,
      officeEndNotificationsEnabled: true,
    });

    // Check in at 10:00 IST
    jest.useFakeTimers().setSystemTime(new Date('2026-12-17T04:30:00.000Z'));
    await h.attendanceService.checkIn(empAuth);

    // Duplicate check-in fails cleanly
    await expect(h.attendanceService.checkIn(empAuth)).rejects.toThrow(ConflictException);

    // Logout must NOT check out employee
    await h.authService.logout(empAuth, { ipAddress: null, userAgent: null });
    const afterLogout = await h.attendanceService.getToday(empAuth);
    expect(afterLogout.record?.status).toBe(AttendanceStatus.CHECKED_IN);
    expect(afterLogout.record?.sessions[0]?.effectiveCheckOutAt).toBeNull();
    expect(h.notifications).toHaveLength(0);

    // At 19:05 IST (13:35Z), polling notifications or visiting attendance triggers 1 reminder and NEVER auto-checks out
    jest.setSystemTime(new Date('2026-12-17T13:35:00.000Z'));
    const inboxFirst = await h.notificationsService.listForUser(empAuth.userId);
    expect(inboxFirst.items).toHaveLength(1);
    expect(inboxFirst.items[0]).toMatchObject({
      type: OFFICE_END_NOTIFICATION_TYPE,
      linkPath: '/time/attendance',
    });

    // Re-polling or visiting getToday does NOT duplicate reminder
    await h.notificationsService.listForUser(empAuth.userId);
    const todayAfterEnd = await h.attendanceService.getToday(empAuth);
    expect(h.notifications).toHaveLength(1);
    expect(todayAfterEnd.record?.status).toBe(AttendanceStatus.CHECKED_IN);
    expect(todayAfterEnd.record?.sessions[0]?.effectiveCheckOutAt).toBeNull();

    // Concurrent check-out conflict guard + valid manual check-out
    (h.prismaMock.attendanceSession.updateMany as jest.Mock).mockResolvedValueOnce({ count: 0 });
    await expect(h.attendanceService.checkOut(empAuth)).rejects.toThrow(ConflictException);

    const out = await h.attendanceService.checkOut(empAuth);
    expect(out.status).toBe(AttendanceStatus.CHECKED_OUT);
    await expect(h.attendanceService.checkOut(empAuth)).rejects.toThrow(BadRequestException);
  });
});
