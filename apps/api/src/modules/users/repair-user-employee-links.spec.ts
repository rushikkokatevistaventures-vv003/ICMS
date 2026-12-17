import { RoleCode, UserStatus } from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import {
  normalizeExpectedDomain,
  repairUserEmployeeLinks,
  validateDirectDatabaseUrl,
} from './repair-user-employee-links.util';

interface MockEmployeeRow {
  id: string;
  userId: string | null;
  employeeCode: string;
  fullName: string;
  workEmail: string;
  employmentType: string;
  employmentStatus: string;
}

interface MockUserRow {
  id: string;
  email: string;
  status: UserStatus;
  userRoles: Array<{ role: { code: string } }>;
}

function createInMemoryPrisma(seed: { employees: MockEmployeeRow[]; users: MockUserRow[] }) {
  const employees = seed.employees.map((e) => ({ ...e }));
  const users = seed.users.map((u) => ({ ...u }));
  const txAuditLogs: Array<Record<string, unknown>> = [];
  const rootAuditLogs: Array<Record<string, unknown>> = [];
  let transactionCount = 0;

  const findEmployees = jest.fn(async () => employees.map((e) => ({ ...e })));
  const findUsers = jest.fn(async (args?: { where?: { email?: { equals: string } } }) => {
    const filtered = args?.where?.email?.equals
      ? users.filter((u) => u.email.toLowerCase() === args.where!.email!.equals.toLowerCase())
      : users;
    return filtered.map((u) => {
      const linked = employees.find((e) => e.userId === u.id) ?? null;
      return {
        ...u,
        employee: linked
          ? { id: linked.id, employeeCode: linked.employeeCode, workEmail: linked.workEmail }
          : null,
      };
    });
  });

  const txClient = {
    employee: {
      findMany: findEmployees,
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; userId: string | null };
          data: { userId: string };
        }) => {
          const target = employees.find((e) => e.id === where.id && e.userId === where.userId);
          if (!target) return { count: 0 };
          target.userId = data.userId;
          return { count: 1 };
        },
      ),
    },
    user: {
      findMany: findUsers,
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        txAuditLogs.push(data);
        return { id: `tx-audit-${txAuditLogs.length}`, ...data };
      }),
    },
  };

  const prisma = {
    employee: {
      findMany: findEmployees,
      updateMany: jest.fn(),
    },
    user: {
      findMany: findUsers,
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        rootAuditLogs.push(data);
        return { id: `root-audit-${rootAuditLogs.length}`, ...data };
      }),
    },
    $transaction: jest.fn(async (fn: (tx: typeof txClient) => Promise<unknown>) => {
      transactionCount += 1;
      const snapshot = employees.map((e) => ({ ...e }));
      const auditLen = txAuditLogs.length;
      try {
        return await fn(txClient);
      } catch (err) {
        employees.splice(0, employees.length, ...snapshot);
        txAuditLogs.splice(auditLen);
        throw err;
      }
    }),
  } as unknown as PrismaClient;

  return {
    prisma,
    txClient,
    employees,
    txAuditLogs,
    rootAuditLogs,
    getTransactionCount: () => transactionCount,
  };
}

describe('validateDirectDatabaseUrl & target safety checks', () => {
  it('requires explicit DIRECT_URL without DATABASE_URL fallback and blocks local, pooled, or dev/staging targets', () => {
    expect(() => validateDirectDatabaseUrl(undefined)).toThrow(/DIRECT_URL must be explicitly set/);
    expect(() => validateDirectDatabaseUrl('')).toThrow(/DIRECT_URL must be explicitly set/);

    expect(() => validateDirectDatabaseUrl('postgres://user:pass@localhost:5432/icms_db')).toThrow(
      /disallowed local, Docker, or pooled host/,
    );

    expect(() =>
      validateDirectDatabaseUrl('postgres://user:pass@pooled.db.prisma.io:5432/postgres'),
    ).toThrow(/disallowed local, Docker, or pooled host/);

    expect(() =>
      validateDirectDatabaseUrl(
        'postgres://user:pass@db.prisma.io:5432/postgres',
        'postgres://user:pass@db.prisma.io:5432/postgres',
      ),
    ).toThrow(/LOCAL_DATABASE_URL/);

    expect(() =>
      validateDirectDatabaseUrl(
        'postgres://user:pass@db.prisma.io:5432/postgres',
        undefined,
        'development',
      ),
    ).toThrow(/APP_ENV/);

    expect(() => normalizeExpectedDomain('icms.local')).toThrow(/disallowed --expected-domain/);

    const valid = validateDirectDatabaseUrl(
      'postgres://user:pass@db.prisma.io:5432/postgres?sslmode=require',
      'postgresql://user:pass@localhost:5432/icms_db',
      'production',
    );
    expect(valid.targetHost).toBe('db.prisma.io');
    expect(valid.targetPort).toBe('5432');
    expect(valid.databasePath).toBe('/postgres');
  });
});

describe('repairUserEmployeeLinks', () => {
  it('previews case-insensitive email matches in dry-run, applies inside transaction with atomic tx audit logs, and is idempotent', async () => {
    const ctx = createInMemoryPrisma({
      employees: [
        {
          id: 'emp-1',
          userId: null,
          employeeCode: 'VV-001',
          fullName: 'Member One',
          workEmail: 'Member.One@Company.com',
          employmentType: 'FULL_TIME',
          employmentStatus: 'ACTIVE',
        },
      ],
      users: [
        {
          id: 'user-admin',
          email: 'origin-admin@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.SUPER_ADMIN } }],
        },
        {
          id: 'user-1',
          email: 'member.one@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.EMPLOYEE } }],
        },
      ],
    });

    const dryRunRes = await repairUserEmployeeLinks(ctx.prisma, {
      dryRun: true,
      expectedDomain: 'company.com',
      actorEmail: 'origin-admin@company.com',
    });

    expect(dryRunRes.mode).toBe('DRY_RUN');
    expect(dryRunRes.targetVerification).toEqual({
      expectedDomain: 'company.com',
      devMarkersDetected: 0,
      matchingSuperAdmins: 1,
    });
    expect(dryRunRes.plannedCount).toBe(1);
    expect(dryRunRes.appliedCount).toBe(0);
    expect(ctx.employees[0]?.userId).toBeNull();
    expect(ctx.txAuditLogs).toHaveLength(0);
    expect(ctx.rootAuditLogs).toHaveLength(0);
    expect(ctx.getTransactionCount()).toBe(0);

    const applyRes = await repairUserEmployeeLinks(ctx.prisma, {
      dryRun: false,
      expectedDomain: 'company.com',
      actorEmail: 'origin-admin@company.com',
    });

    expect(applyRes.mode).toBe('APPLIED');
    expect(applyRes.appliedCount).toBe(1);
    expect(ctx.employees[0]?.userId).toBe('user-1');
    expect(ctx.getTransactionCount()).toBe(1);
    // Audit log is recorded strictly inside the Serializable tx, never outside it
    expect(ctx.rootAuditLogs).toHaveLength(0);
    expect(ctx.txAuditLogs).toHaveLength(1);
    expect(ctx.txAuditLogs[0]).toMatchObject({
      actorUserId: 'user-admin',
      action: 'EMPLOYEE_USER_LINKED',
      entityType: 'Employee',
      entityId: 'emp-1',
    });

    // Second run is idempotent with zero additional mutations or audit logs
    const secondRun = await repairUserEmployeeLinks(ctx.prisma, {
      dryRun: false,
      expectedDomain: 'company.com',
      actorEmail: 'origin-admin@company.com',
    });
    expect(secondRun.plannedCount).toBe(0);
    expect(secondRun.appliedCount).toBe(0);
    expect(secondRun.alreadyLinkedCount).toBe(1);
    expect(ctx.txAuditLogs).toHaveLength(1);
  });

  it('rolls back employee updates if transactional audit logging fails', async () => {
    const ctx = createInMemoryPrisma({
      employees: [
        {
          id: 'emp-1',
          userId: null,
          employeeCode: 'VV-001',
          fullName: 'Member One',
          workEmail: 'member@company.com',
          employmentType: 'FULL_TIME',
          employmentStatus: 'ACTIVE',
        },
      ],
      users: [
        {
          id: 'user-admin',
          email: 'origin-admin@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.SUPER_ADMIN } }],
        },
        {
          id: 'user-1',
          email: 'member@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.EMPLOYEE } }],
        },
      ],
    });
    ctx.txClient.auditLog.create.mockRejectedValueOnce(new Error('Audit write failure'));

    await expect(
      repairUserEmployeeLinks(ctx.prisma, {
        dryRun: false,
        expectedDomain: 'company.com',
        actorEmail: 'origin-admin@company.com',
      }),
    ).rejects.toThrow(/Audit write failure/);

    expect(ctx.employees[0]?.userId).toBeNull();
    expect(ctx.txAuditLogs).toHaveLength(0);
  });

  it('refuses databases containing development seed markers or missing expected SUPER_ADMIN domain', async () => {
    const devDbCtx = createInMemoryPrisma({
      employees: [
        {
          id: 'dev-emp-1',
          userId: null,
          employeeCode: 'DEV-EMP-001',
          fullName: '[DEMO] Super Admin',
          workEmail: 'dev-admin@icms.local',
          employmentType: 'FULL_TIME',
          employmentStatus: 'ACTIVE',
        },
      ],
      users: [
        {
          id: 'user-admin',
          email: 'origin-admin@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.SUPER_ADMIN } }],
        },
      ],
    });

    await expect(
      repairUserEmployeeLinks(devDbCtx.prisma, { dryRun: true, expectedDomain: 'company.com' }),
    ).rejects.toThrow(/development database/i);

    const wrongDomainCtx = createInMemoryPrisma({
      employees: [],
      users: [
        {
          id: 'user-other-admin',
          email: 'admin@otherdomain.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.SUPER_ADMIN } }],
        },
      ],
    });

    await expect(
      repairUserEmployeeLinks(wrongDomainCtx.prisma, {
        dryRun: true,
        expectedDomain: 'company.com',
      }),
    ).rejects.toThrow(/unexpected database/i);
  });

  it('fails safely on role validation mismatches, duplicate normalized emails, and existing link conflicts', async () => {
    const disallowedRoleCtx = createInMemoryPrisma({
      employees: [
        {
          id: 'emp-admin',
          userId: null,
          employeeCode: 'VV-099',
          fullName: 'Admin Person',
          workEmail: 'admin@company.com',
          employmentType: 'FULL_TIME',
          employmentStatus: 'ACTIVE',
        },
      ],
      users: [
        {
          id: 'user-admin',
          email: 'admin@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.SUPER_ADMIN } }],
        },
      ],
    });

    await expect(
      repairUserEmployeeLinks(disallowedRoleCtx.prisma, {
        dryRun: false,
        expectedDomain: 'company.com',
      }),
    ).rejects.toThrow(/INVALID_USER_ROLE/);
    expect(disallowedRoleCtx.employees[0]?.userId).toBeNull();

    const duplicateEmailCtx = createInMemoryPrisma({
      employees: [
        {
          id: 'emp-dup',
          userId: null,
          employeeCode: 'VV-010',
          fullName: 'Dup User',
          workEmail: 'dup@company.com',
          employmentType: 'FULL_TIME',
          employmentStatus: 'ACTIVE',
        },
      ],
      users: [
        {
          id: 'user-admin',
          email: 'origin-admin@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.SUPER_ADMIN } }],
        },
        {
          id: 'u-a',
          email: 'dup@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.EMPLOYEE } }],
        },
        {
          id: 'u-b',
          email: 'DUP@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.EMPLOYEE } }],
        },
      ],
    });

    await expect(
      repairUserEmployeeLinks(duplicateEmailCtx.prisma, {
        dryRun: false,
        expectedDomain: 'company.com',
      }),
    ).rejects.toThrow(/AMBIGUOUS_USER_EMAIL/);

    const conflictLinkCtx = createInMemoryPrisma({
      employees: [
        {
          id: 'emp-conflict',
          userId: 'other-user-id',
          employeeCode: 'VV-020',
          fullName: 'Existing Link',
          workEmail: 'target@company.com',
          employmentType: 'FULL_TIME',
          employmentStatus: 'ACTIVE',
        },
      ],
      users: [
        {
          id: 'user-admin',
          email: 'origin-admin@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.SUPER_ADMIN } }],
        },
        {
          id: 'target-user-id',
          email: 'target@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.EMPLOYEE } }],
        },
        {
          id: 'other-user-id',
          email: 'other@company.com',
          status: UserStatus.ACTIVE,
          userRoles: [{ role: { code: RoleCode.EMPLOYEE } }],
        },
      ],
    });

    await expect(
      repairUserEmployeeLinks(conflictLinkCtx.prisma, {
        dryRun: false,
        expectedDomain: 'company.com',
      }),
    ).rejects.toThrow(/EMPLOYEE_LINKED_TO_DIFFERENT_USER/);
    expect(conflictLinkCtx.employees[0]?.userId).toBe('other-user-id');
  });
});
