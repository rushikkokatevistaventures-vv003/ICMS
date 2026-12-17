import { DEFAULT_ROLE_PERMISSIONS, LeaveCategory, PERMISSIONS, RoleCode } from '@icms/shared';

export const SYSTEM_ROLE_META: Record<RoleCode, { name: string; description: string }> = {
  [RoleCode.SUPER_ADMIN]: {
    name: 'Super Admin',
    description:
      'Full platform configuration, user provisioning, audit logs, and fallback approvals.',
  },
  [RoleCode.HR_ADMIN]: {
    name: 'HR / Admin',
    description: 'Employee lifecycle, contracts, attendance oversight, and leave approvals.',
  },
  [RoleCode.PROJECT_MANAGER]: {
    name: 'Project Manager',
    description: 'Assigned projects, team allocation, task delivery, and timesheet approvals.',
  },
  [RoleCode.EMPLOYEE]: {
    name: 'Employee',
    description: 'Self-service attendance, time tracking, tasks, and leave requests.',
  },
  [RoleCode.FINANCE]: {
    name: 'Finance',
    description:
      'Project budgets, expenses, billing configurations, quotations, invoices, and payments.',
  },
};

export const SYSTEM_LEAVE_TYPES: Array<{ code: LeaveCategory; name: string }> = [
  { code: LeaveCategory.CASUAL, name: 'Casual Leave' },
  { code: LeaveCategory.SICK, name: 'Sick Leave' },
  { code: LeaveCategory.PAID, name: 'Paid Leave' },
  { code: LeaveCategory.UNPAID, name: 'Unpaid Leave' },
  { code: LeaveCategory.EMERGENCY, name: 'Emergency Leave' },
  { code: LeaveCategory.OTHER, name: 'Other Leave' },
];

export interface MetadataSyncPrismaClient {
  permission: {
    upsert: (args: {
      where: { key: string };
      update: { module: string };
      create: { key: string; module: string; description: string };
    }) => Promise<unknown>;
    findMany: () => Promise<Array<{ id: string; key: string }>>;
  };
  role: {
    upsert: (args: {
      where: { code: RoleCode };
      update: { name: string; description: string };
      create: { code: RoleCode; name: string; description: string; isSystem: boolean };
    }) => Promise<{ id: string }>;
  };
  rolePermission: {
    upsert: (args: {
      where: { roleId_permissionId: { roleId: string; permissionId: string } };
      update: Record<string, never>;
      create: { roleId: string; permissionId: string };
    }) => Promise<unknown>;
  };
  leaveType: {
    upsert: (args: {
      where: { code: LeaveCategory };
      update: { name: string };
      create: { code: LeaveCategory; name: string; isActive: boolean };
    }) => Promise<unknown>;
  };
  companySetting: {
    upsert: (args: {
      where: { key: string };
      update: Record<string, never>;
      create: { key: string; value: never; description: string };
    }) => Promise<unknown>;
  };
}

/**
 * Synchronizes idempotent system metadata (permissions, default role grants, leave types,
 * and missing default company settings) without deleting additional/custom role-permission
 * assignments or overwriting existing administrator-configured settings.
 */
export async function syncSystemMetadata(prisma: MetadataSyncPrismaClient): Promise<void> {
  for (const key of Object.values(PERMISSIONS)) {
    const [moduleName] = key.split(':');
    await prisma.permission.upsert({
      where: { key },
      update: { module: moduleName ?? 'system' },
      create: {
        key,
        module: moduleName ?? 'system',
        description: `Permission ${key}`,
      },
    });
  }

  const allPermissions = await prisma.permission.findMany();
  const permIdByKey = new Map(allPermissions.map((p) => [p.key, p.id]));

  for (const roleCode of Object.values(RoleCode)) {
    const meta = SYSTEM_ROLE_META[roleCode];
    const role = await prisma.role.upsert({
      where: { code: roleCode },
      update: { name: meta.name, description: meta.description },
      create: {
        code: roleCode,
        name: meta.name,
        description: meta.description,
        isSystem: true,
      },
    });

    for (const key of DEFAULT_ROLE_PERMISSIONS[roleCode]) {
      const permissionId = permIdByKey.get(key);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  for (const lt of SYSTEM_LEAVE_TYPES) {
    await prisma.leaveType.upsert({
      where: { code: lt.code },
      update: { name: lt.name },
      create: { code: lt.code, name: lt.name, isActive: true },
    });
  }

  await prisma.companySetting.upsert({
    where: { key: 'timezone' },
    update: {},
    create: {
      key: 'timezone',
      value: 'Asia/Kolkata' as never,
      description: 'Primary business timezone for attendance and weekly timesheets',
    },
  });

  const defaultMfaPolicy =
    process.env.NODE_ENV === 'production'
      ? { mode: 'OPTIONAL', mandatoryRoles: [] }
      : { mode: 'OPTIONAL', mandatoryRoles: [] };

  await prisma.companySetting.upsert({
    where: { key: 'security.mfa_policy' },
    update: {},
    create: {
      key: 'security.mfa_policy',
      value: defaultMfaPolicy as never,
      description: 'Company-wide MFA enforcement policy (OPTIONAL by default)',
    },
  });

  await prisma.companySetting.upsert({
    where: { key: 'attendance.office_hours' },
    update: {},
    create: {
      key: 'attendance.office_hours',
      value: {
        officeStartTime: '10:00',
        officeEndTime: '19:00',
        timezone: 'Asia/Kolkata',
        enforceEarlyCheckInRestriction: false,
        officeEndNotificationsEnabled: true,
      } as never,
      description:
        'Company office hours, timezone, early check-in rule, and end-of-day reminder policy',
    },
  });
}
