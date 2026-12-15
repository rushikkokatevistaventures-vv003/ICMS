import { PrismaClient } from '@prisma/client';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bootstrapInitialSuperAdmin } from '../src/modules/users/bootstrap-admin.util';

function loadRootEnvIfNeeded(): void {
  if (process.env.DATABASE_URL && process.env.DIRECT_URL) return;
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

async function main() {
  loadRootEnvIfNeeded();
  if (!process.env.DIRECT_URL && process.env.DATABASE_URL) {
    process.env.DIRECT_URL = process.env.DATABASE_URL;
  }

  const email = process.env.BOOTSTRAP_ADMIN_EMAIL ?? '';
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
  if (!email || !password) {
    throw new Error(
      'Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD environment variables (password is never read from CLI arguments).',
    );
  }

  const prisma = new PrismaClient();
  await prisma.$connect();
  try {
    const result = await bootstrapInitialSuperAdmin(prisma, { email, password });
    console.log(
      JSON.stringify({
        bootstrapped: true,
        userId: result.userId,
        email: result.email,
        role: result.role,
        mfaNote: 'Complete mandatory TOTP MFA enrollment on first sign-in.',
      }),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Bootstrap failed:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
