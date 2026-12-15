import { RoleCode, UserStatus } from '@icms/shared';
import { Prisma, PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { z } from 'zod';

const bootstrapInputSchema = z.object({
  email: z.string().trim().email('A valid email address is required'),
  password: z
    .string()
    .min(12, 'BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters')
    .max(128, 'BOOTSTRAP_ADMIN_PASSWORD must not exceed 128 characters'),
});

const FORBIDDEN_PASSWORDS = ['devonlypass', 'replace-with', 'changeme', 'password123'];

export interface BootstrapSuperAdminResult {
  userId: string;
  email: string;
  role: RoleCode.SUPER_ADMIN;
}

/**
 * Provisions the single initial production SUPER_ADMIN account cleanly inside a
 * serializable transaction. Refuses duplicate runs once any SUPER_ADMIN exists.
 */
export async function bootstrapInitialSuperAdmin(
  prisma: PrismaClient,
  input: { email: string; password: string },
): Promise<BootstrapSuperAdminResult> {
  const parsed = bootstrapInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((i) => i.message).join('; '));
  }

  const email = parsed.data.email.toLowerCase();
  const password = parsed.data.password;
  const loweredPassword = password.toLowerCase();
  if (FORBIDDEN_PASSWORDS.some((token) => loweredPassword.includes(token))) {
    throw new Error(
      'BOOTSTRAP_ADMIN_PASSWORD cannot reuse development or placeholder passphrases.',
    );
  }

  const superAdminRole = await prisma.role.findUnique({
    where: { code: RoleCode.SUPER_ADMIN },
  });
  if (!superAdminRole) {
    throw new Error(
      'SUPER_ADMIN role not found. Run system metadata seed first (NODE_ENV=production SEED_DEV_DATA=false pnpm --filter @icms/api db:seed).',
    );
  }

  const rolePermCount = await prisma.rolePermission.count({
    where: { roleId: superAdminRole.id },
  });
  if (rolePermCount === 0) {
    throw new Error(
      'SUPER_ADMIN role permissions are not seeded. Run metadata seed first (NODE_ENV=production SEED_DEV_DATA=false pnpm --filter @icms/api db:seed).',
    );
  }

  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });

  return prisma.$transaction(
    async (tx) => {
      const existingAdmins = await tx.userRole.count({
        where: { roleId: superAdminRole.id },
      });
      if (existingAdmins > 0) {
        throw new Error(
          'Initial SUPER_ADMIN account already exists. Duplicate bootstrap is forbidden; provision additional admins via the authenticated Admin UI.',
        );
      }

      const existingEmail = await tx.user.findUnique({ where: { email } });
      if (existingEmail) {
        throw new Error('A user account with this email already exists.');
      }

      const user = await tx.user.create({
        data: {
          email,
          passwordHash,
          status: UserStatus.ACTIVE,
          mustChangePassword: false,
          userRoles: {
            create: [{ roleId: superAdminRole.id }],
          },
        },
        select: { id: true, email: true },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          action: 'SUPER_ADMIN_BOOTSTRAPPED',
          entityType: 'User',
          entityId: user.id,
          afterState: {
            email: user.email,
            role: RoleCode.SUPER_ADMIN,
            source: 'CLI_BOOTSTRAP',
          },
        },
      });

      return {
        userId: user.id,
        email: user.email,
        role: RoleCode.SUPER_ADMIN,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}
