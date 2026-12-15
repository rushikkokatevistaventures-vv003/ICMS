import { ALL_PERMISSION_KEYS, RoleCode } from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import { resolveIntegrationDbUrl } from '../../test/test-db.util';

describe('PostgreSQL Live Schema, Seed & Constraints (DB Integration)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    const dbUrl = resolveIntegrationDbUrl();

    prisma = new PrismaClient({
      datasources: { db: { url: dbUrl } },
    });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('verifies PostgreSQL connectivity and seeded RBAC/LeaveType metadata', async () => {
    const ping = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`;
    expect(ping[0]?.ok).toBe(1);

    const [roleCount, permCount, leaveTypeCount] = await Promise.all([
      prisma.role.count(),
      prisma.permission.count(),
      prisma.leaveType.count(),
    ]);

    expect(roleCount).toBe(Object.values(RoleCode).length);
    expect(permCount).toBe(ALL_PERMISSION_KEYS.length);
    expect(leaveTypeCount).toBe(6);
  });

  it('enforces PostgreSQL partial unique index uq_one_running_timer_per_emp', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const dept = await prisma.department.findFirstOrThrow();
    const desig = await prisma.designation.findFirstOrThrow();
    const emp = await prisma.employee.create({
      data: {
        employeeCode: `PG-TIMER-${suffix}`,
        fullName: 'PG Timer Constraint Test Employee',
        workEmail: `pg-timer-${suffix}@test.local`,
        departmentId: dept.id,
        designationId: desig.id,
        employmentType: 'FULL_TIME',
        joiningDate: new Date('2026-01-01'),
      },
    });

    const project = await prisma.project.create({
      data: {
        projectCode: `PG-PRJ-${suffix}`,
        name: 'PG Constraint Verification Project',
        projectManagerId: emp.id,
      },
    });

    const workLog = await prisma.workLog.create({
      data: {
        employeeId: emp.id,
        projectId: project.id,
        workDate: new Date('2026-12-14'),
        activityType: 'DEVELOPMENT',
        description: 'Constraint test log',
        entryMode: 'TIMER',
      },
    });

    try {
      await prisma.timeSession.create({
        data: {
          workLogId: workLog.id,
          employeeId: emp.id,
          startedAt: new Date(),
          endedAt: null,
        },
      });

      // Second concurrent open session for same employee MUST fail at PostgreSQL level
      await expect(
        prisma.timeSession.create({
          data: {
            workLogId: workLog.id,
            employeeId: emp.id,
            startedAt: new Date(),
            endedAt: null,
          },
        }),
      ).rejects.toThrow(/uq_one_running_timer_per_emp|Unique constraint/);
    } finally {
      await prisma.timeSession.deleteMany({ where: { workLogId: workLog.id } });
      await prisma.workLog.delete({ where: { id: workLog.id } });
      await prisma.project.delete({ where: { id: project.id } });
      await prisma.employee.delete({ where: { id: emp.id } });
    }
  });

  it('enforces PostgreSQL CHECK constraint chk_approval_no_self_assign', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const dept = await prisma.department.findFirstOrThrow();
    const desig = await prisma.designation.findFirstOrThrow();
    const emp = await prisma.employee.create({
      data: {
        employeeCode: `PG-APPR-${suffix}`,
        fullName: 'PG Approval Constraint Test Employee',
        workEmail: `pg-appr-${suffix}@test.local`,
        departmentId: dept.id,
        designationId: desig.id,
        employmentType: 'FULL_TIME',
        joiningDate: new Date('2026-01-01'),
      },
    });
    const leaveType = await prisma.leaveType.findFirstOrThrow();

    const leave = await prisma.leaveRequest.create({
      data: {
        employeeId: emp.id,
        leaveTypeId: leaveType.id,
        startDate: new Date('2026-12-20'),
        endDate: new Date('2026-12-20'),
        totalDays: 1,
        reason: 'Constraint test',
      },
    });

    try {
      await expect(
        prisma.approval.create({
          data: {
            entityType: 'LEAVE_REQUEST',
            leaveRequestId: leave.id,
            requesterEmployeeId: emp.id,
            assignedApproverId: emp.id,
          },
        }),
      ).rejects.toThrow(/chk_approval_no_self_assign/);
    } finally {
      await prisma.leaveRequest.delete({ where: { id: leave.id } });
      await prisma.employee.delete({ where: { id: emp.id } });
    }
  });
});
