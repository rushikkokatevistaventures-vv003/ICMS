import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmploymentType, RoleCode, UserStatus } from '@icms/shared';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../auth/crypto.service';
import { MfaPolicyService } from '../auth/mfa-policy.service';
import { OrganizationService } from '../organization/organization.service';
import { StorageService } from '../storage/storage.service';
import { UsersService } from './users.service';

interface EmpRow {
  id: string;
  userId: string | null;
  employeeCode: string;
  fullName: string;
  workEmail: string;
  employmentType: EmploymentType;
  employmentStatus: string;
}

interface UserRow {
  id: string;
  email: string;
  passwordHash: string;
  status: UserStatus;
  mustChangePassword: boolean;
  createdAt: Date;
  roles: RoleCode[];
}

function createAutoLinkHarness(initial?: { employees?: EmpRow[]; users?: UserRow[] }) {
  const employees: EmpRow[] = (initial?.employees ?? []).map((e) => ({ ...e }));
  const users: UserRow[] = (initial?.users ?? []).map((u) => ({ ...u }));
  const roles = [
    { id: 'role-emp', code: RoleCode.EMPLOYEE, name: 'Employee' },
    { id: 'role-pm', code: RoleCode.PROJECT_MANAGER, name: 'Project Manager' },
  ];
  const txAudits: Array<Record<string, unknown>> = [];
  const rootAudits: Array<Record<string, unknown>> = [];
  let seq = 1;

  const matchesInsensitive = (a: string, filter: unknown): boolean => {
    if (typeof filter === 'string') return a === filter;
    if (filter && typeof filter === 'object' && 'equals' in filter) {
      const f = filter as { equals: string; mode?: string };
      return f.mode === 'insensitive' ? a.toLowerCase() === f.equals.toLowerCase() : a === f.equals;
    }
    return false;
  };

  const makeEmployeeRepo = () => ({
    findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const orList = (where.OR as Array<Record<string, unknown>>) ?? [where];
      return (
        employees.find((e) =>
          orList.some((clause) => {
            if ('employeeCode' in clause && e.employeeCode === clause.employeeCode) return true;
            if ('workEmail' in clause && matchesInsensitive(e.workEmail, clause.workEmail)) {
              return true;
            }
            return false;
          }),
        ) ?? null
      );
    }),
    findUnique: jest.fn(
      async ({ where }: { where: { id?: string } }) =>
        employees.find((e) => e.id === where.id) ?? null,
    ),
    findMany: jest.fn(async ({ where }: { where?: { workEmail?: unknown } } = {}) =>
      employees
        .filter((e) =>
          !where?.workEmail ? true : matchesInsensitive(e.workEmail, where.workEmail),
        )
        .map((e) => ({ ...e })),
    ),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row: EmpRow = {
        id: `emp-${seq++}`,
        userId: (data.userId as string | null) ?? null,
        employeeCode: data.employeeCode as string,
        fullName: data.fullName as string,
        workEmail: data.workEmail as string,
        employmentType: data.employmentType as EmploymentType,
        employmentStatus: (data.employmentStatus as string) ?? 'ACTIVE',
      };
      employees.push(row);
      return { ...row };
    }),
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string; userId: string | null };
        data: { userId: string };
      }) => {
        const hit = employees.find((e) => e.id === where.id && e.userId === where.userId);
        if (!hit) return { count: 0 };
        hit.userId = data.userId;
        return { count: 1 };
      },
    ),
  });

  const makeUserRepo = () => ({
    findFirst: jest.fn(
      async ({ where }: { where: { email?: unknown } }) =>
        users.find((u) => matchesInsensitive(u.email, where.email)) ?? null,
    ),
    findMany: jest.fn(async ({ where }: { where?: { email?: unknown } } = {}) =>
      users
        .filter((u) => (!where?.email ? true : matchesInsensitive(u.email, where.email)))
        .map((u) => {
          const linkedEmp = employees.find((e) => e.userId === u.id) ?? null;
          return {
            ...u,
            employee: linkedEmp ? { id: linkedEmp.id, employeeCode: linkedEmp.employeeCode } : null,
            userRoles: u.roles.map((code) => ({ role: { code } })),
          };
        }),
    ),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row: UserRow = {
        id: `user-${seq++}`,
        email: data.email as string,
        passwordHash: data.passwordHash as string,
        status: UserStatus.ACTIVE,
        mustChangePassword: Boolean(data.mustChangePassword ?? true),
        createdAt: new Date(),
        roles: [RoleCode.EMPLOYEE],
      };
      users.push(row);
      return {
        id: row.id,
        email: row.email,
        status: row.status,
        mustChangePassword: row.mustChangePassword,
        createdAt: row.createdAt,
      };
    }),
  });

  const txClient = {
    employee: makeEmployeeRepo(),
    user: makeUserRepo(),
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        txAudits.push(data);
        return { id: `audit-${txAudits.length}`, ...data };
      }),
    },
  };

  const prismaMock = {
    employee: makeEmployeeRepo(),
    user: makeUserRepo(),
    role: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        roles.filter((r) => where.id.in.includes(r.id)),
      ),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        rootAudits.push(data);
        return data;
      }),
    },
    $transaction: jest.fn(async (arg: unknown) => {
      if (typeof arg === 'function') {
        const empSnap = employees.map((e) => ({ ...e }));
        const userSnap = users.map((u) => ({ ...u }));
        const auditLen = txAudits.length;
        try {
          return await (arg as (tx: typeof txClient) => Promise<unknown>)(txClient);
        } catch (err) {
          employees.splice(0, employees.length, ...empSnap);
          users.splice(0, users.length, ...userSnap);
          txAudits.splice(auditLen);
          throw err;
        }
      }
      return arg;
    }),
  } as unknown as PrismaService;

  const auditService = new AuditService(prismaMock);
  const orgService = new OrganizationService(
    prismaMock,
    auditService,
    {} as StorageService,
    { get: jest.fn() } as unknown as ConfigService,
  );
  const usersService = new UsersService(
    prismaMock,
    { hashPassword: jest.fn().mockResolvedValue('$argon2id$hashed') } as unknown as CryptoService,
    auditService,
    {} as MfaPolicyService,
  );

  const actor: AuthContext = {
    userId: 'admin-1',
    sessionId: 'sess-1',
    email: 'origin-admin@company.com',
    authState: 'AUTHENTICATED' as AuthContext['authState'],
    mustChangePassword: false,
    mfaEnabled: false,
    mfaRequiredByRole: false,
    roles: [RoleCode.SUPER_ADMIN],
    permissions: [],
    employeeId: null,
    employeeCode: null,
    fullName: null,
  };

  return {
    actor,
    orgService,
    usersService,
    txClient,
    employees,
    users,
    txAudits,
    rootAudits,
  };
}

describe('Automatic User–Employee Email Linking', () => {
  it('Scenario A: links existing unlinked User Account case-insensitively on employee creation and audits transactionally', async () => {
    const h = createAutoLinkHarness({
      users: [
        {
          id: 'u-alice',
          email: 'alice.dev@company.com',
          passwordHash: '$argon2id$hash',
          status: UserStatus.ACTIVE,
          mustChangePassword: false,
          createdAt: new Date(),
          roles: [RoleCode.EMPLOYEE],
        },
      ],
    });

    const preview = await h.orgService.previewUserLinkByWorkEmail('  Alice.Dev@Company.COM ');
    expect(preview.status).toBe('WILL_LINK');
    expect(preview.matchedEmail).toBe('alice.dev@company.com');

    const created = await h.orgService.createEmployee(h.actor, {
      employeeCode: 'VV-010',
      fullName: 'Alice Developer',
      workEmail: '  Alice.Dev@Company.COM ',
      joiningDate: '2026-12-17',
      employmentType: EmploymentType.FULL_TIME,
    });

    expect(created.userId).toBe('u-alice');
    expect(created.hasLinkedUser).toBe(true);
    expect(created.linkOutcome).toBe('LINKED');
    expect(h.txAudits.map((a) => a.action)).toEqual(['EMPLOYEE_CREATED', 'EMPLOYEE_USER_LINKED']);
    expect(h.rootAudits).toHaveLength(0);
  });

  it('Scenario B: links existing unlinked Employee case-insensitively when provisioning a User Account without exposing secrets', async () => {
    const h = createAutoLinkHarness({
      employees: [
        {
          id: 'e-bob',
          userId: null,
          employeeCode: 'VV-011',
          fullName: 'Bob Engineer',
          workEmail: 'bob.eng@company.com',
          employmentType: EmploymentType.FULL_TIME,
          employmentStatus: 'ACTIVE',
        },
      ],
    });

    const res = await h.usersService.createUser(h.actor, {
      email: '  Bob.Eng@COMPANY.com  ',
      temporaryPassword: 'StrongTempPassword#2026',
      roleIds: ['role-emp'],
    });

    expect(res.email).toBe('bob.eng@company.com');
    expect(res.linkOutcome).toBe('LINKED');
    expect(res.linkedEmployee).toMatchObject({
      id: 'e-bob',
      employeeCode: 'VV-011',
      fullName: 'Bob Engineer',
    });
    expect(h.employees[0]?.userId).toBe(res.id);
    expect(h.txAudits.map((a) => a.action)).toEqual(['USER_PROVISIONED', 'EMPLOYEE_USER_LINKED']);
    expect(JSON.stringify(h.txAudits)).not.toContain('StrongTempPassword#2026');
    expect(JSON.stringify(h.txAudits)).not.toContain('$argon2id$');
  });

  it('Scenario C: creates unlinked employee or user cleanly when no matching record exists', async () => {
    const h = createAutoLinkHarness();

    const emp = await h.orgService.createEmployee(h.actor, {
      employeeCode: 'VV-012',
      fullName: 'Charlie New',
      workEmail: 'charlie@company.com',
      joiningDate: '2026-12-17',
      employmentType: EmploymentType.INTERN,
    });
    expect(emp.userId).toBeNull();
    expect(emp.hasLinkedUser).toBe(false);
    expect(emp.linkOutcome).toBe('NO_MATCH');
    expect(h.users).toHaveLength(0);

    const usr = await h.usersService.createUser(h.actor, {
      email: 'dana@company.com',
      temporaryPassword: 'StrongTempPassword#2026',
      roleIds: ['role-pm'],
    });
    expect(usr.linkedEmployee).toBeNull();
    expect(usr.linkOutcome).toBe('NO_MATCH');
    expect(h.employees).toHaveLength(1);
  });

  it('never overwrites an existing Employee.userId, avoids multi-employee links, and rejects ambiguous matches', async () => {
    const h = createAutoLinkHarness({
      employees: [
        {
          id: 'e-existing',
          userId: 'u-shared',
          employeeCode: 'VV-020',
          fullName: 'Existing Owner',
          workEmail: 'old@company.com',
          employmentType: EmploymentType.FULL_TIME,
          employmentStatus: 'ACTIVE',
        },
      ],
      users: [
        {
          id: 'u-shared',
          email: 'shared@company.com',
          passwordHash: '$argon2id$hash',
          status: UserStatus.ACTIVE,
          mustChangePassword: false,
          createdAt: new Date(),
          roles: [RoleCode.EMPLOYEE],
        },
        {
          id: 'u-dup-1',
          email: 'Ambig@company.com',
          passwordHash: '$argon2id$hash',
          status: UserStatus.ACTIVE,
          mustChangePassword: false,
          createdAt: new Date(),
          roles: [RoleCode.EMPLOYEE],
        },
        {
          id: 'u-dup-2',
          email: 'ambig@company.com',
          passwordHash: '$argon2id$hash',
          status: UserStatus.ACTIVE,
          mustChangePassword: false,
          createdAt: new Date(),
          roles: [RoleCode.EMPLOYEE],
        },
      ],
    });

    const alreadyLinkedPreview =
      await h.orgService.previewUserLinkByWorkEmail('shared@company.com');
    expect(alreadyLinkedPreview.status).toBe('CONFLICT_ALREADY_LINKED');

    const secondEmp = await h.orgService.createEmployee(h.actor, {
      employeeCode: 'VV-021',
      fullName: 'Second Profile',
      workEmail: 'shared@company.com',
      joiningDate: '2026-12-17',
      employmentType: EmploymentType.FULL_TIME,
    });
    expect(secondEmp.userId).toBeNull();
    expect(secondEmp.linkOutcome).toBe('SKIPPED_ALREADY_LINKED');
    expect(h.employees[0]?.userId).toBe('u-shared');

    const ambigPreview = await h.orgService.previewUserLinkByWorkEmail('ambig@company.com');
    expect(ambigPreview.status).toBe('CONFLICT_AMBIGUOUS');

    const ambigEmp = await h.orgService.createEmployee(h.actor, {
      employeeCode: 'VV-022',
      fullName: 'Ambiguous Match',
      workEmail: 'ambig@company.com',
      joiningDate: '2026-12-17',
      employmentType: EmploymentType.FREELANCER,
    });
    expect(ambigEmp.userId).toBeNull();
    expect(ambigEmp.linkOutcome).toBe('SKIPPED_AMBIGUOUS');

    // Concurrent race rollback check on createUser
    h.txClient.employee.updateMany.mockResolvedValueOnce({ count: 0 });
    const raceHarness = createAutoLinkHarness({
      employees: [
        {
          id: 'e-race',
          userId: null,
          employeeCode: 'VV-023',
          fullName: 'Race Employee',
          workEmail: 'race@company.com',
          employmentType: EmploymentType.FULL_TIME,
          employmentStatus: 'ACTIVE',
        },
      ],
    });
    raceHarness.txClient.employee.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      raceHarness.usersService.createUser(raceHarness.actor, {
        email: 'race@company.com',
        temporaryPassword: 'StrongTempPassword#2026',
        roleIds: ['role-emp'],
      }),
    ).rejects.toThrow(ConflictException);
    expect(raceHarness.users).toHaveLength(0);
    expect(raceHarness.txAudits).toHaveLength(0);
  });
});
