import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_ROLE_PERMISSIONS,
  EmploymentStatus,
  EmploymentType,
  PERMISSIONS,
  RoleCode,
  UserStatus,
} from '@icms/shared';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../auth/crypto.service';
import { MfaPolicyService } from '../auth/mfa-policy.service';
import { OrganizationService } from '../organization/organization.service';
import { StorageService } from '../storage/storage.service';
import { UsersService } from './users.service';

describe('Admin & HR RBAC, Lifecycle & Historical Record Protection', () => {
  const hrActor: AuthContext = {
    userId: 'u-hr',
    sessionId: 's-hr',
    email: 'hr@company.com',
    authState: 'AUTHENTICATED' as AuthContext['authState'],
    mustChangePassword: false,
    mfaEnabled: false,
    mfaRequiredByRole: false,
    roles: [RoleCode.HR_ADMIN],
    permissions: [],
    employeeId: 'e-hr',
    employeeCode: 'HR-001',
    fullName: 'HR Admin',
  };

  const superActor: AuthContext = {
    ...hrActor,
    userId: 'u-super',
    email: 'super@company.com',
    roles: [RoleCode.SUPER_ADMIN],
    employeeId: null,
    employeeCode: null,
    fullName: null,
  };

  function createHarness() {
    const audits: Array<Record<string, unknown>> = [];
    const users = [
      {
        id: 'u-super',
        email: 'super@company.com',
        status: UserStatus.ACTIVE,
        failedLoginAttempts: 0,
        lockedUntil: null,
        userRoles: [{ role: { id: 'r-super', code: RoleCode.SUPER_ADMIN, name: 'Super Admin' } }],
        employee: { id: 'e-super', employeeCode: 'ADM-001' },
        _count: { uploadedDocs: 0, assignedRolesByMe: 0, auditLogs: 0, updatedSettings: 0 },
      },
      {
        id: 'u-emp',
        email: 'emp@company.com',
        status: UserStatus.ACTIVE,
        failedLoginAttempts: 0,
        lockedUntil: null,
        userRoles: [{ role: { id: 'r-emp', code: RoleCode.EMPLOYEE, name: 'Employee' } }],
        employee: null as { id: string; employeeCode: string } | null,
        _count: { uploadedDocs: 0, assignedRolesByMe: 0, auditLogs: 1, updatedSettings: 0 },
      },
      {
        id: 'u-clean',
        email: 'clean@company.com',
        status: UserStatus.ACTIVE,
        failedLoginAttempts: 0,
        lockedUntil: null,
        userRoles: [{ role: { id: 'r-emp', code: RoleCode.EMPLOYEE, name: 'Employee' } }],
        employee: null,
        _count: { uploadedDocs: 0, assignedRolesByMe: 0, auditLogs: 0, updatedSettings: 0 },
      },
    ];
    const employees = [
      {
        id: 'e-super',
        userId: 'u-super',
        employeeCode: 'ADM-001',
        fullName: 'Super User',
        workEmail: 'super@company.com',
        departmentId: null as string | null,
        designationId: null,
        employmentType: EmploymentType.FULL_TIME,
        employmentStatus: EmploymentStatus.ACTIVE,
        user: { userRoles: [{ role: { code: RoleCode.SUPER_ADMIN } }] },
        _count: {
          headedDepts: 0,
          subordinates: 0,
          contracts: 0,
          documents: 0,
          ownedClients: 0,
          ownedLeads: 0,
          recordedInteractions: 0,
          managedProjects: 0,
          projectMemberships: 0,
          uploadedProjectDocs: 0,
          createdTasks: 0,
          taskAssignments: 0,
          assignedTasksByMe: 0,
          taskComments: 0,
          taskAttachments: 0,
          taskStatusChanges: 0,
          timesheetSubmissions: 0,
          workLogs: 0,
          timeSessions: 0,
          attendanceRecords: 1,
          leaveRequests: 0,
          correctionsSubject: 0,
          correctionsRequested: 0,
          approvalsRequested: 0,
          approvalsAssigned: 0,
          approvalsDecided: 0,
          incurredExpenses: 0,
        },
      },
      {
        id: 'e-hist',
        userId: null as string | null,
        employeeCode: 'VV-050',
        fullName: 'Historical Emp',
        workEmail: 'hist@company.com',
        departmentId: 'dept-active',
        designationId: null,
        employmentType: EmploymentType.FULL_TIME,
        employmentStatus: EmploymentStatus.ACTIVE,
        user: null,
        _count: {
          headedDepts: 0,
          subordinates: 0,
          contracts: 0,
          documents: 0,
          ownedClients: 0,
          ownedLeads: 0,
          recordedInteractions: 0,
          managedProjects: 0,
          projectMemberships: 0,
          uploadedProjectDocs: 0,
          createdTasks: 0,
          taskAssignments: 0,
          assignedTasksByMe: 0,
          taskComments: 0,
          taskAttachments: 0,
          taskStatusChanges: 0,
          timesheetSubmissions: 0,
          workLogs: 0,
          timeSessions: 0,
          attendanceRecords: 3,
          leaveRequests: 0,
          correctionsSubject: 0,
          correctionsRequested: 0,
          approvalsRequested: 0,
          approvalsAssigned: 0,
          approvalsDecided: 0,
          incurredExpenses: 0,
        },
      },
      {
        id: 'e-clean',
        userId: null as string | null,
        employeeCode: 'VV-051',
        fullName: 'Clean Emp',
        workEmail: 'clean-emp@company.com',
        departmentId: null as string | null,
        designationId: null,
        employmentType: EmploymentType.INTERN,
        employmentStatus: EmploymentStatus.ACTIVE,
        user: null,
        _count: {
          headedDepts: 0,
          subordinates: 0,
          contracts: 0,
          documents: 0,
          ownedClients: 0,
          ownedLeads: 0,
          recordedInteractions: 0,
          managedProjects: 0,
          projectMemberships: 0,
          uploadedProjectDocs: 0,
          createdTasks: 0,
          taskAssignments: 0,
          assignedTasksByMe: 0,
          taskComments: 0,
          taskAttachments: 0,
          taskStatusChanges: 0,
          timesheetSubmissions: 0,
          workLogs: 0,
          timeSessions: 0,
          attendanceRecords: 0,
          leaveRequests: 0,
          correctionsSubject: 0,
          correctionsRequested: 0,
          approvalsRequested: 0,
          approvalsAssigned: 0,
          approvalsDecided: 0,
          incurredExpenses: 0,
        },
      },
    ];
    const departments = [
      {
        id: 'dept-active',
        code: 'ENG',
        name: 'Engineering',
        isActive: true,
        _count: { employees: 1 },
      },
      {
        id: 'dept-empty',
        code: 'TMP',
        name: 'Temporary',
        isActive: true,
        _count: { employees: 0 },
      },
    ];
    const roles = [
      { id: 'r-super', code: RoleCode.SUPER_ADMIN, name: 'Super Admin' },
      { id: 'r-emp', code: RoleCode.EMPLOYEE, name: 'Employee' },
    ];

    const prismaMock = {
      user: {
        findMany: jest.fn(
          async ({
            where,
          }: {
            where?: { userRoles?: { none?: { role?: { code?: RoleCode } } } };
          }) => {
            const excludedRole = where?.userRoles?.none?.role?.code;
            return users
              .filter(
                (u) => !excludedRole || !u.userRoles.some((ur) => ur.role.code === excludedRole),
              )
              .map((u) => ({
                id: u.id,
                email: u.email,
                status: u.status,
                mustChangePassword: false,
                lastLoginAt: null,
                createdAt: new Date('2026-12-17T00:00:00.000Z'),
                mfaConfiguration: { isEnabled: false, verifiedAt: null },
                employee: u.employee
                  ? { ...u.employee, fullName: u.email, employmentType: EmploymentType.FULL_TIME }
                  : null,
                userRoles: u.userRoles,
              }));
          },
        ),
        findFirst: jest.fn(async () => null),
        findUnique: jest.fn(
          async ({ where }: { where: { id: string } }) =>
            users.find((u) => u.id === where.id) ?? null,
        ),
        count: jest.fn(
          async ({ where }: { where: { id?: { not: string } } }) =>
            users.filter(
              (u) =>
                u.id !== where.id?.not &&
                u.status === UserStatus.ACTIVE &&
                u.userRoles.some((ur) => ur.role.code === RoleCode.SUPER_ADMIN),
            ).length,
        ),
        update: jest.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const u = users.find((x) => x.id === where.id)!;
            Object.assign(u, data);
            return u;
          },
        ),
        delete: jest.fn(async ({ where }: { where: { id: string } }) => {
          const idx = users.findIndex((x) => x.id === where.id);
          if (idx >= 0) users.splice(idx, 1);
        }),
      },
      role: {
        findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
          roles.filter((r) => where.id.in.includes(r.id)),
        ),
      },
      userRole: { deleteMany: jest.fn(), createMany: jest.fn() },
      session: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      mfaConfiguration: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      employee: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          const hit = employees.find((e) => e.id === where.id);
          return hit ? { ...hit } : null;
        }),
        update: jest.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const e = employees.find((x) => x.id === where.id)!;
            Object.assign(e, data);
            return { ...e };
          },
        ),
        delete: jest.fn(async ({ where }: { where: { id: string } }) => {
          const idx = employees.findIndex((x) => x.id === where.id);
          if (idx >= 0) employees.splice(idx, 1);
        }),
        count: jest.fn(
          async ({ where }: { where: { departmentId?: string } }) =>
            employees.filter(
              (e) =>
                e.departmentId === where.departmentId &&
                e.employmentStatus !== EmploymentStatus.INACTIVE &&
                e.employmentStatus !== EmploymentStatus.TERMINATED,
            ).length,
        ),
      },
      department: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          const hit = departments.find((d) => d.id === where.id);
          return hit ? { ...hit } : null;
        }),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const d = departments.find((x) => x.id === where.id)!;
            Object.assign(d, data);
            return { ...d };
          },
        ),
        delete: jest.fn(async ({ where }: { where: { id: string } }) => {
          const idx = departments.findIndex((x) => x.id === where.id);
          if (idx >= 0) departments.splice(idx, 1);
        }),
      },
      auditLog: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          audits.push(data);
          return data;
        }),
      },
      $transaction: jest.fn(async (fn: unknown) =>
        typeof fn === 'function'
          ? (fn as (tx: unknown) => Promise<unknown>)(prismaMock)
          : Promise.all(fn as []),
      ),
    } as unknown as PrismaService;

    const audit = new AuditService(prismaMock);
    const usersService = new UsersService(
      prismaMock,
      { hashPassword: jest.fn().mockResolvedValue('hash') } as unknown as CryptoService,
      audit,
      {
        isMfaRequiredForUserRoles: jest.fn().mockResolvedValue(false),
      } as unknown as MfaPolicyService,
    );
    const orgService = new OrganizationService(
      prismaMock,
      audit,
      {} as StorageService,
      { get: jest.fn() } as unknown as ConfigService,
    );

    return { usersService, orgService, users, employees, departments, audits, prismaMock };
  }

  it('blocks HR Admin from creating, modifying, disabling, deleting, or granting SUPER_ADMIN accounts', async () => {
    const h = createHarness();

    await expect(
      h.usersService.createUser(hrActor, {
        email: 'rogue@company.com',
        temporaryPassword: 'StrongTempPassword#2026',
        roleIds: ['r-super'],
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      h.usersService.updateUser(hrActor, 'u-super', { email: 'x@company.com' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      h.usersService.updateStatus(hrActor, 'u-super', UserStatus.DISABLED),
    ).rejects.toThrow(ForbiddenException);
    await expect(h.usersService.updateRoles(hrActor, 'u-emp', ['r-super'])).rejects.toThrow(
      ForbiddenException,
    );
    await expect(h.usersService.deleteUser(hrActor, 'u-super')).rejects.toThrow(ForbiddenException);
    await expect(
      h.orgService.updateEmployee(hrActor, 'e-super', {
        employmentStatus: EmploymentStatus.INACTIVE,
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(h.orgService.deleteEmployee(hrActor, 'e-super')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('allows HR Admin to edit regular user email case-insensitively and audits changes while protecting last active Super Admin', async () => {
    const h = createHarness();

    const updated = await h.usersService.updateUser(hrActor, 'u-emp', {
      email: '  New.Emp@COMPANY.com ',
    });
    expect(updated.email).toBe('new.emp@company.com');
    expect(h.audits.some((a) => a.action === 'USER_UPDATED')).toBe(true);

    // Even a peer Super Admin cannot delete or disable the last active Super Admin
    const peerSuper: AuthContext = { ...superActor, userId: 'u-peer-super' };
    await expect(
      h.usersService.updateStatus(peerSuper, 'u-super', UserStatus.DISABLED),
    ).rejects.toThrow(BadRequestException);
    await expect(h.usersService.deleteUser(peerSuper, 'u-super')).rejects.toThrow(
      BadRequestException,
    );
    await expect(h.usersService.updateRoles(peerSuper, 'u-super', ['r-emp'])).rejects.toThrow(
      BadRequestException,
    );
  });

  it('preserves historical User, Employee, and Department records and permits safe deletion only when empty and unlinked', async () => {
    const h = createHarness();

    await expect(h.usersService.deleteUser(hrActor, 'u-emp')).rejects.toThrow(ConflictException);
    const delUserRes = await h.usersService.deleteUser(hrActor, 'u-clean');
    expect(delUserRes.deleted).toBe(true);

    await expect(h.orgService.deleteEmployee(hrActor, 'e-hist')).rejects.toThrow(ConflictException);
    const deactEmp = await h.orgService.updateEmployee(hrActor, 'e-hist', {
      employmentStatus: EmploymentStatus.INACTIVE,
    });
    expect(deactEmp.employmentStatus).toBe(EmploymentStatus.INACTIVE);

    const delEmpRes = await h.orgService.deleteEmployee(hrActor, 'e-clean');
    expect(delEmpRes.deleted).toBe(true);

    await expect(h.orgService.deleteDepartment(hrActor, 'dept-active')).rejects.toThrow(
      ConflictException,
    );
    const deactDept = await h.orgService.updateDepartment(hrActor, 'dept-active', {
      isActive: false,
    });
    expect(deactDept.isActive).toBe(false);

    const delDeptRes = await h.orgService.deleteDepartment(hrActor, 'dept-empty');
    expect(delDeptRes.deleted).toBe(true);
    expect(h.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'USER_DELETED',
        'EMPLOYEE_DEACTIVATED',
        'EMPLOYEE_DELETED',
        'DEPARTMENT_DEACTIVATED',
        'DEPARTMENT_DELETED',
      ]),
    );
  });

  it('excludes SUPER_ADMIN accounts from HR_ADMIN listUsers while preserving full visibility for SUPER_ADMIN', async () => {
    const h = createHarness();

    const hrList = await h.usersService.listUsers(hrActor);
    expect(hrList.map((u) => u.id)).toEqual(['u-emp', 'u-clean']);
    expect(hrList.some((u) => u.roles.some((r) => r.code === RoleCode.SUPER_ADMIN))).toBe(false);
    expect(h.prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userRoles: {
            none: { role: { code: RoleCode.SUPER_ADMIN } },
          },
        },
      }),
    );

    const superList = await h.usersService.listUsers(superActor);
    expect(superList.map((u) => u.id)).toEqual(['u-super', 'u-emp', 'u-clean']);
    expect(h.prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: undefined,
      }),
    );
  });

  it('grants HR_ADMIN user/org/office-hours permissions without SETTINGS_MANAGE and denies non-admin roles', () => {
    expect(DEFAULT_ROLE_PERMISSIONS[RoleCode.HR_ADMIN]).toEqual(
      expect.arrayContaining([
        PERMISSIONS.USERS_READ,
        PERMISSIONS.USERS_CREATE,
        PERMISSIONS.USERS_MANAGE,
        PERMISSIONS.ROLES_READ,
        PERMISSIONS.ROLES_ASSIGN,
        PERMISSIONS.EMPLOYEES_DELETE,
        PERMISSIONS.ORG_DELETE,
        PERMISSIONS.OFFICE_HOURS_MANAGE,
      ]),
    );
    expect(DEFAULT_ROLE_PERMISSIONS[RoleCode.HR_ADMIN]).not.toContain(PERMISSIONS.SETTINGS_MANAGE);

    for (const role of [RoleCode.EMPLOYEE, RoleCode.PROJECT_MANAGER, RoleCode.FINANCE]) {
      expect(DEFAULT_ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.OFFICE_HOURS_MANAGE);
      expect(DEFAULT_ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.USERS_MANAGE);
      expect(DEFAULT_ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.EMPLOYEES_DELETE);
      expect(DEFAULT_ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.ORG_DELETE);
    }
  });
});
