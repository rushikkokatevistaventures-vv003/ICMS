import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, RoleCode } from '@icms/shared';
import { MetadataSyncPrismaClient, syncSystemMetadata } from './seed-metadata.util';

function createMetadataMock(initial?: {
  permissions?: Array<{ id: string; key: string; module: string; description: string }>;
  roles?: Array<{
    id: string;
    code: RoleCode;
    name: string;
    description: string;
    isSystem: boolean;
  }>;
  rolePermissions?: Array<{ roleId: string; permissionId: string }>;
  companySettings?: Array<{ key: string; value: unknown; description: string }>;
}) {
  let seq = 1;
  const permissions = [...(initial?.permissions ?? [])];
  const roles = [...(initial?.roles ?? [])];
  const rolePermissions = [...(initial?.rolePermissions ?? [])];
  const leaveTypes: Array<{ code: string; name: string; isActive: boolean }> = [];
  const companySettings = [...(initial?.companySettings ?? [])];

  const prismaMock: MetadataSyncPrismaClient = {
    permission: {
      upsert: async ({ where, update, create }) => {
        const hit = permissions.find((p) => p.key === where.key);
        if (hit) {
          hit.module = update.module;
          return hit;
        }
        const row = { id: `perm-${seq++}`, ...create };
        permissions.push(row);
        return row;
      },
      findMany: async () => permissions.map((p) => ({ id: p.id, key: p.key })),
    },
    role: {
      upsert: async ({ where, update, create }) => {
        const hit = roles.find((r) => r.code === where.code);
        if (hit) {
          hit.name = update.name;
          hit.description = update.description;
          return hit;
        }
        const row = { id: `role-${seq++}`, ...create };
        roles.push(row);
        return row;
      },
    },
    rolePermission: {
      upsert: async ({ where, create }) => {
        const exists = rolePermissions.find(
          (rp) =>
            rp.roleId === where.roleId_permissionId.roleId &&
            rp.permissionId === where.roleId_permissionId.permissionId,
        );
        if (exists) return exists;
        rolePermissions.push({ ...create });
        return create;
      },
    },
    leaveType: {
      upsert: async ({ where, update, create }) => {
        const hit = leaveTypes.find((lt) => lt.code === where.code);
        if (hit) {
          hit.name = update.name;
          return hit;
        }
        const row = { ...create };
        leaveTypes.push(row);
        return row;
      },
    },
    companySetting: {
      upsert: async ({ where, create }) => {
        const hit = companySettings.find((s) => s.key === where.key);
        if (hit) return hit;
        const row = { ...create };
        companySettings.push(row);
        return row;
      },
    },
  };

  return {
    prismaMock,
    permissions,
    roles,
    rolePermissions,
    leaveTypes,
    companySettings,
  };
}

describe('syncSystemMetadata (non-destructive seed behavior)', () => {
  it('adds missing defaults idempotently while preserving custom role permissions and custom office hours', async () => {
    const customPermission = {
      id: 'perm-custom-1',
      key: 'custom:extra_report',
      module: 'custom',
      description: 'Custom admin grant',
    };
    const hrRole = {
      id: 'role-hr-existing',
      code: RoleCode.HR_ADMIN,
      name: 'HR / Admin',
      description: 'Existing HR role',
      isSystem: true,
    };
    const customOfficeHours = {
      officeStartTime: '09:30',
      officeEndTime: '18:30',
      timezone: 'UTC',
      enforceEarlyCheckInRestriction: true,
      officeEndNotificationsEnabled: false,
    };

    const state = createMetadataMock({
      permissions: [customPermission],
      roles: [hrRole],
      rolePermissions: [{ roleId: hrRole.id, permissionId: customPermission.id }],
      companySettings: [
        {
          key: 'attendance.office_hours',
          value: customOfficeHours,
          description: 'Admin customized',
        },
      ],
    });

    await syncSystemMetadata(state.prismaMock);
    await syncSystemMetadata(state.prismaMock);

    // Preserves custom additional role permission instead of deleting non-default entries
    expect(
      state.rolePermissions.some(
        (rp) => rp.roleId === hrRole.id && rp.permissionId === customPermission.id,
      ),
    ).toBe(true);

    // Adds every default permission for HR_ADMIN without duplicates on re-run
    const hrAssignedKeys = state.rolePermissions
      .filter((rp) => rp.roleId === hrRole.id)
      .map((rp) => state.permissions.find((p) => p.id === rp.permissionId)?.key);
    expect(hrAssignedKeys).toEqual(
      expect.arrayContaining([
        customPermission.key,
        ...DEFAULT_ROLE_PERMISSIONS[RoleCode.HR_ADMIN],
      ]),
    );
    expect(new Set(hrAssignedKeys).size).toBe(hrAssignedKeys.length);

    // Preserves administrator-configured office hours
    const officeSetting = state.companySettings.find((s) => s.key === 'attendance.office_hours');
    expect(officeSetting?.value).toEqual(customOfficeHours);
  });

  it('seeds default 10:00-19:00 Asia/Kolkata office hours and all PERMISSIONS when empty', async () => {
    const state = createMetadataMock();
    await syncSystemMetadata(state.prismaMock);

    expect(state.permissions.map((p) => p.key)).toEqual(
      expect.arrayContaining(Object.values(PERMISSIONS)),
    );
    expect(state.companySettings.find((s) => s.key === 'attendance.office_hours')?.value).toEqual({
      officeStartTime: '10:00',
      officeEndTime: '19:00',
      timezone: 'Asia/Kolkata',
      enforceEarlyCheckInRestriction: false,
      officeEndNotificationsEnabled: true,
    });
  });
});
