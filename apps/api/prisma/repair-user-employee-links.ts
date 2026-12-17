import { RoleCode } from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  normalizeExpectedDomain,
  repairUserEmployeeLinks,
  validateDirectDatabaseUrl,
} from '../src/modules/users/repair-user-employee-links.util';

function loadRootEnvIfNeeded(): void {
  if (process.env.DIRECT_URL) return;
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

function parseCliArgs(argv: string[]): {
  dryRun: boolean;
  allowedRoles?: RoleCode[];
  expectedDomain: string;
  actorEmail?: string;
} {
  const hasDryRunFlag = argv.includes('--dry-run');
  const hasApplyFlag = argv.includes('--apply');

  if (hasDryRunFlag && hasApplyFlag) {
    throw new Error('Cannot specify both --dry-run and --apply in the same invocation.');
  }

  let allowedRoles: RoleCode[] | undefined;
  let expectedDomainRaw: string | undefined;
  let actorEmail: string | undefined;

  for (const arg of argv) {
    if (arg.startsWith('--roles=')) {
      const raw = arg.slice('--roles='.length).trim();
      if (!raw) throw new Error('--roles requires a comma-separated list of role codes.');
      allowedRoles = raw.split(',').map((r) => r.trim().toUpperCase() as RoleCode);
    } else if (arg.startsWith('--expected-domain=')) {
      expectedDomainRaw = arg.slice('--expected-domain='.length).trim();
      if (!expectedDomainRaw) throw new Error('--expected-domain cannot be empty.');
    } else if (arg.startsWith('--actor-email=')) {
      actorEmail = arg.slice('--actor-email='.length).trim();
      if (!actorEmail) throw new Error('--actor-email cannot be empty.');
    } else if (arg !== '--dry-run' && arg !== '--apply') {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (!expectedDomainRaw) {
    throw new Error(
      'Missing required --expected-domain=<domain> flag (e.g. --expected-domain=vistaventures.online) to prevent running against an unexpected database.',
    );
  }

  return {
    dryRun: !hasApplyFlag,
    allowedRoles,
    expectedDomain: normalizeExpectedDomain(expectedDomainRaw),
    actorEmail,
  };
}

async function main() {
  loadRootEnvIfNeeded();

  const cli = parseCliArgs(process.argv.slice(2));
  const target = validateDirectDatabaseUrl(
    process.env.DIRECT_URL,
    process.env.LOCAL_DATABASE_URL,
    process.env.APP_ENV,
  );

  // Both dry-run and apply connect exclusively through the explicit DIRECT_URL datasource.
  const prisma = new PrismaClient({
    datasources: { db: { url: target.directUrl } },
  });
  await prisma.$connect();

  try {
    const dbMeta = await prisma.$queryRaw<Array<{ current_database: string }>>`
      SELECT current_database()
    `;
    const result = await repairUserEmployeeLinks(prisma, {
      dryRun: cli.dryRun,
      allowedRoles: cli.allowedRoles,
      expectedDomain: cli.expectedDomain,
      actorEmail: cli.actorEmail,
    });
    console.log(
      JSON.stringify(
        {
          databaseTarget: {
            host: target.targetHost,
            port: target.targetPort,
            databasePath: target.databasePath,
            currentDatabase: dbMeta[0]?.current_database ?? null,
          },
          ...result,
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
  console.error(
    'User-Employee link repair failed:',
    err instanceof Error ? err.message : 'Unknown error',
  );
  process.exit(1);
});
