import {
  DEFAULT_DEV_MFA_POLICY,
  MFA_POLICY_SETTING_KEY,
  MfaPolicyConfig,
  RoleCode,
  isMfaRequiredForRoles,
} from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadRootEnvIfNeeded(): void {
  if (process.env.DATABASE_URL) return;
  const candidate = resolve(__dirname, '../../../.env');
  if (!existsSync(candidate)) return;
  for (const line of readFileSync(candidate, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const rawVal = trimmed.slice(eqIdx + 1).trim();
    const unquoted =
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
        ? rawVal.slice(1, -1)
        : rawVal;
    if (!(key in process.env)) {
      process.env[key] = unquoted;
    }
  }
}

/**
 * Strictly gated development-only MFA recovery reset utility.
 * Clears stale MFA enrollment so a locked-out dev account must re-enroll
 * via QR/TOTP + fresh single-use recovery codes on next sign-in if required by active policy.
 */
async function main() {
  loadRootEnvIfNeeded();

  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run dev MFA recovery reset in production.');
  }
  if (process.env.ALLOW_DEV_MFA_RESET !== 'true') {
    throw new Error(
      'Set ALLOW_DEV_MFA_RESET=true explicitly to authorize this development-only MFA reset.',
    );
  }

  const emailArgIdx = process.argv.indexOf('--email');
  const rawEmail =
    emailArgIdx >= 0 ? process.argv[emailArgIdx + 1] : process.env.DEV_MFA_RESET_EMAIL;
  const email = rawEmail?.trim().toLowerCase();
  if (!email) {
    throw new Error('Provide target account with --email dev-admin@icms.local.');
  }
  if (email !== 'dev-admin@icms.local') {
    throw new Error(
      'Development MFA recovery reset is strictly restricted to the intended dev Super Admin account (dev-admin@icms.local).',
    );
  }

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        mfaConfiguration: { select: { id: true, isEnabled: true } },
        userRoles: { include: { role: { select: { code: true } } } },
      },
    });
    if (!user) {
      throw new Error(`No user account found for ${email}.`);
    }

    const now = new Date();
    const roles = user.userRoles.map((ur) => ur.role.code as RoleCode);
    if (!roles.includes(RoleCode.SUPER_ADMIN)) {
      throw new Error(`Target account ${email} does not hold the SUPER_ADMIN role.`);
    }
    const policyRow = await prisma.companySetting.findUnique({
      where: { key: MFA_POLICY_SETTING_KEY },
    });
    const policy =
      policyRow?.value && typeof policyRow.value === 'object'
        ? (policyRow.value as unknown as MfaPolicyConfig)
        : DEFAULT_DEV_MFA_POLICY;
    const mfaRequiredByRole = isMfaRequiredForRoles(roles, policy);

    const [deletedMfa, revokedSessions] = await prisma.$transaction([
      prisma.mfaConfiguration.deleteMany({ where: { userId: user.id } }),
      prisma.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'DEV_MFA_RESET' },
      }),
      prisma.auditLog.create({
        data: {
          actorUserId: user.id,
          action: 'DEV_MFA_RESET',
          entityType: 'User',
          entityId: user.id,
          afterState: {
            email: user.email,
            mfaWasEnabled: Boolean(user.mfaConfiguration?.isEnabled),
            mfaRequiredByRole,
          },
        },
      }),
    ]);

    console.log(
      JSON.stringify(
        {
          email: user.email,
          mfaConfigurationCleared: deletedMfa.count > 0,
          revokedSessions: revokedSessions.count,
          nextLoginState: mfaRequiredByRole ? 'MFA_SETUP_REQUIRED' : 'AUTHENTICATED',
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
