import { RoleCode, UserStatus } from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { mkdtempSync } from 'node:fs';
import { bootstrapInitialSuperAdmin } from './bootstrap-admin.util';

describe('bootstrapInitialSuperAdmin', () => {
  it('creates initial SUPER_ADMIN with Argon2id hash and audit log, and blocks duplicates', async () => {
    const createdAudit: Array<Record<string, unknown>> = [];
    let superAdminCount = 0;
    const users = new Map<string, Record<string, unknown>>();

    const mockPrisma = {
      role: {
        findUnique: jest.fn().mockResolvedValue({ id: 'role-super', code: RoleCode.SUPER_ADMIN }),
      },
      rolePermission: {
        count: jest.fn().mockResolvedValue(55),
      },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          userRole: {
            count: jest.fn(async () => superAdminCount),
          },
          user: {
            findUnique: jest.fn(
              async ({ where }: { where: { email: string } }) => users.get(where.email) ?? null,
            ),
            create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
              const user = { id: 'user-bootstrap-1', ...data };
              users.set(data.email as string, user);
              superAdminCount += 1;
              return user;
            }),
          },
          auditLog: {
            create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
              createdAudit.push(data);
              return data;
            }),
          },
        }),
      ),
    } as unknown as PrismaClient;

    const strongPass = `ProdBootstrap!${mkdtempSync.name}#2026`;
    const res = await bootstrapInitialSuperAdmin(mockPrisma, {
      email: 'Founder.Admin@Company.com',
      password: strongPass,
    });

    expect(res).toEqual({
      userId: 'user-bootstrap-1',
      email: 'founder.admin@company.com',
      role: RoleCode.SUPER_ADMIN,
    });

    const savedUser = users.get('founder.admin@company.com')!;
    expect(savedUser.status).toBe(UserStatus.ACTIVE);
    expect(await argon2.verify(savedUser.passwordHash as string, strongPass)).toBe(true);

    expect(createdAudit).toHaveLength(1);
    expect(createdAudit[0]?.action).toBe('SUPER_ADMIN_BOOTSTRAPPED');
    expect(JSON.stringify(createdAudit[0])).not.toContain(strongPass);
    expect(JSON.stringify(createdAudit[0])).not.toContain(savedUser.passwordHash);

    await expect(
      bootstrapInitialSuperAdmin(mockPrisma, {
        email: 'second-admin@company.com',
        password: strongPass,
      }),
    ).rejects.toThrow(/already exists/i);
  });

  it('rejects weak, placeholder, or invalid email inputs and missing role metadata', async () => {
    const emptyPrisma = {
      role: { findUnique: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaClient;

    await expect(
      bootstrapInitialSuperAdmin(emptyPrisma, {
        email: 'not-an-email',
        password: 'ValidStrongPassword#2026',
      }),
    ).rejects.toThrow(/email/i);

    await expect(
      bootstrapInitialSuperAdmin(emptyPrisma, {
        email: 'admin@company.com',
        password: 'short',
      }),
    ).rejects.toThrow(/12 characters/i);

    await expect(
      bootstrapInitialSuperAdmin(emptyPrisma, {
        email: 'admin@company.com',
        password: 'DevOnlyPass#2026!',
      }),
    ).rejects.toThrow(/placeholder|development/i);

    await expect(
      bootstrapInitialSuperAdmin(emptyPrisma, {
        email: 'admin@company.com',
        password: 'ValidStrongPassword#2026',
      }),
    ).rejects.toThrow(/metadata seed/i);
  });
});
