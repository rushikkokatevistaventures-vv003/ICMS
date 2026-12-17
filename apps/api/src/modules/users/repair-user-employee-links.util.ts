import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, RoleCode, UserStatus } from '@icms/shared';
import { Prisma, PrismaClient } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';

export interface PlannedUserEmployeeLink {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  workEmail: string;
  userId: string;
  userEmail: string;
  userRoles: RoleCode[];
}

export interface AlreadyLinkedRecord {
  employeeId: string;
  employeeCode: string;
  workEmail: string;
  userId: string;
  userEmail: string | null;
}

export interface RepairConflict {
  code:
    | 'AMBIGUOUS_EMPLOYEE_EMAIL'
    | 'AMBIGUOUS_USER_EMAIL'
    | 'EMPLOYEE_LINKED_TO_DIFFERENT_USER'
    | 'USER_ALREADY_LINKED_TO_OTHER_EMPLOYEE'
    | 'INVALID_USER_STATUS'
    | 'INVALID_USER_ROLE'
    | 'UNEXPECTED_TARGET_DOMAIN';
  message: string;
  details: Record<string, unknown>;
}

export interface DirectUrlValidationResult {
  directUrl: string;
  targetHost: string;
  targetPort: string;
  databasePath: string;
}

export interface RepairUserEmployeeLinksOptions {
  dryRun?: boolean;
  allowedRoles?: RoleCode[];
  expectedDomain: string;
  actorEmail?: string;
}

export interface RepairUserEmployeeLinksResult {
  mode: 'DRY_RUN' | 'APPLIED';
  targetVerification: {
    expectedDomain: string;
    devMarkersDetected: number;
    matchingSuperAdmins: number;
  };
  allowedRoles: RoleCode[];
  actorUserId: string | null;
  plannedCount: number;
  appliedCount: number;
  alreadyLinkedCount: number;
  plannedLinks: PlannedUserEmployeeLink[];
  alreadyLinked: AlreadyLinkedRecord[];
  unmatchedEmployees: Array<{ employeeId: string; employeeCode: string; workEmail: string }>;
  unlinkedUsersWithoutEmployee: Array<{
    userId: string;
    email: string;
    roles: RoleCode[];
  }>;
}

type ReadClient = Pick<Prisma.TransactionClient, 'employee' | 'user'>;

interface LoadedEmployee {
  id: string;
  userId: string | null;
  employeeCode: string;
  fullName: string;
  workEmail: string;
  employmentType: string;
  employmentStatus: string;
}

interface LoadedUser {
  id: string;
  email: string;
  status: UserStatus;
  userRoles: Array<{
    role: {
      code: string;
      rolePermissions?: Array<{ permission: { key: string } }>;
    };
  }>;
  employee: {
    id: string;
    employeeCode: string;
    workEmail: string;
  } | null;
}

const DISALLOWED_DIRECT_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '0.0.0.0',
  'postgres',
  'icms-postgres',
  'host.docker.internal',
  'pooled.db.prisma.io',
  'accelerate.prisma-data.net',
]);

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeExpectedDomain(rawDomain: string): string {
  const domain = rawDomain.trim().toLowerCase().replace(/^@+/, '');
  if (!domain || !domain.includes('.') || domain === 'icms.local' || domain.endsWith('.local')) {
    throw new Error(
      `Invalid or disallowed --expected-domain "${rawDomain}". Provide a non-local production email domain.`,
    );
  }
  return domain;
}

/**
 * Validates that DIRECT_URL is explicitly configured (never falling back from DATABASE_URL)
 * and does not point to a local, Docker, or pooled development endpoint.
 * Never logs or returns raw credentials or query tokens.
 */
export function validateDirectDatabaseUrl(
  directUrlRaw: string | undefined,
  localUrlRaw?: string,
  appEnv?: string,
): DirectUrlValidationResult {
  const normalizedAppEnv = appEnv?.trim().toLowerCase();
  if (
    normalizedAppEnv === 'development' ||
    normalizedAppEnv === 'staging' ||
    normalizedAppEnv === 'test'
  ) {
    throw new Error(`Refusing to run production link repair when APP_ENV="${appEnv}".`);
  }

  const trimmed = directUrlRaw?.trim();
  if (!trimmed) {
    throw new Error(
      'DIRECT_URL must be explicitly set before connecting (fallback from DATABASE_URL is disabled).',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('DIRECT_URL is not a valid PostgreSQL connection URL.');
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`DIRECT_URL must use postgres:// or postgresql:// protocol.`);
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || DISALLOWED_DIRECT_HOSTS.has(host) || host.endsWith('.local')) {
    throw new Error(
      `Refusing to connect DIRECT_URL to disallowed local, Docker, or pooled host "${host || 'unknown'}".`,
    );
  }

  if (localUrlRaw?.trim()) {
    let localParsed: URL | null = null;
    try {
      localParsed = new URL(localUrlRaw.trim());
    } catch {
      localParsed = null;
    }
    if (
      trimmed === localUrlRaw.trim() ||
      (localParsed &&
        localParsed.hostname.toLowerCase() === host &&
        (localParsed.port || '5432') === (parsed.port || '5432') &&
        localParsed.pathname === parsed.pathname)
    ) {
      throw new Error('DIRECT_URL matches LOCAL_DATABASE_URL; refusing to target development DB.');
    }
  }

  return {
    directUrl: trimmed,
    targetHost: host,
    targetPort: parsed.port || '5432',
    databasePath: parsed.pathname || '/',
  };
}

function validateAllowedRoles(allowedRoles?: RoleCode[]): RoleCode[] {
  const validRoleValues = new Set<string>(Object.values(RoleCode));
  const resolved = allowedRoles && allowedRoles.length > 0 ? allowedRoles : [RoleCode.EMPLOYEE];
  for (const role of resolved) {
    if (!validRoleValues.has(role)) {
      throw new Error(`Invalid role in allowedRoles: ${String(role)}`);
    }
  }
  return Array.from(new Set(resolved));
}

function hasAttendancePermission(user: LoadedUser, roles: RoleCode[]): boolean {
  const dbPermissionsLoaded = user.userRoles.some(
    (ur) => Array.isArray(ur.role.rolePermissions) && ur.role.rolePermissions.length > 0,
  );
  if (dbPermissionsLoaded) {
    return user.userRoles.some((ur) =>
      (ur.role.rolePermissions ?? []).some(
        (rp) => rp.permission.key === PERMISSIONS.ATTENDANCE_OWN,
      ),
    );
  }
  return roles.some((role) =>
    (DEFAULT_ROLE_PERMISSIONS[role] ?? []).includes(PERMISSIONS.ATTENDANCE_OWN),
  );
}

async function computeRepairPlan(
  client: ReadClient,
  allowedRoles: RoleCode[],
  expectedDomain: string,
  actorEmail?: string,
) {
  let actorUserId: string | null = null;
  if (actorEmail) {
    const normalizedActor = normalizeEmail(actorEmail);
    if (!normalizedActor.endsWith(`@${expectedDomain}`)) {
      throw new Error(
        `Database target safety check failed: --actor-email (${actorEmail}) does not belong to expected domain "@${expectedDomain}".`,
      );
    }
    const matchingActors = await client.user.findMany({
      where: { email: { equals: normalizedActor, mode: 'insensitive' } },
      select: {
        id: true,
        email: true,
        status: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    const actor = matchingActors[0];
    if (matchingActors.length !== 1 || !actor) {
      throw new Error(
        `Unable to resolve unique actor account for --actor-email=${actorEmail} (found ${matchingActors.length}).`,
      );
    }
    const actorRoles = actor.userRoles.map((ur) => ur.role.code as RoleCode);
    if (
      actor.status !== UserStatus.ACTIVE ||
      (!actorRoles.includes(RoleCode.SUPER_ADMIN) && !actorRoles.includes(RoleCode.HR_ADMIN))
    ) {
      throw new Error(
        `Actor account ${actor.email} must be ACTIVE with SUPER_ADMIN or HR_ADMIN role.`,
      );
    }
    actorUserId = actor.id;
  }

  const employees = (await client.employee.findMany({
    orderBy: { employeeCode: 'asc' },
    select: {
      id: true,
      userId: true,
      employeeCode: true,
      fullName: true,
      workEmail: true,
      employmentType: true,
      employmentStatus: true,
    },
  })) as LoadedEmployee[];

  const users = (await client.user.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      email: true,
      status: true,
      userRoles: {
        select: {
          role: {
            select: {
              code: true,
              rolePermissions: {
                select: {
                  permission: { select: { key: true } },
                },
              },
            },
          },
        },
      },
      employee: {
        select: {
          id: true,
          employeeCode: true,
          workEmail: true,
        },
      },
    },
  })) as LoadedUser[];

  const devEmployees = employees.filter(
    (e) =>
      e.employeeCode.toUpperCase().startsWith('DEV-EMP-') ||
      e.fullName.toUpperCase().startsWith('[DEMO]') ||
      normalizeEmail(e.workEmail).endsWith('@icms.local'),
  );
  const devUsers = users.filter(
    (u) =>
      normalizeEmail(u.email).endsWith('@icms.local') || normalizeEmail(u.email).startsWith('dev-'),
  );
  const devMarkersDetected = devEmployees.length + devUsers.length;
  if (devMarkersDetected > 0) {
    throw new Error(
      `Database target safety check failed: detected ${devMarkersDetected} development/demo record(s) (DEV-EMP-* / [DEMO] / @icms.local). Refusing to run against a development database.`,
    );
  }

  const matchingSuperAdmins = users.filter(
    (u) =>
      u.status === UserStatus.ACTIVE &&
      normalizeEmail(u.email).endsWith(`@${expectedDomain}`) &&
      u.userRoles.some((ur) => ur.role.code === RoleCode.SUPER_ADMIN),
  ).length;
  if (matchingSuperAdmins === 0) {
    throw new Error(
      `Database target safety check failed: no ACTIVE SUPER_ADMIN user found under "@${expectedDomain}". Refusing to run against an unexpected database.`,
    );
  }

  const conflicts: RepairConflict[] = [];
  const employeesByEmail = new Map<string, LoadedEmployee[]>();
  for (const emp of employees) {
    const key = normalizeEmail(emp.workEmail);
    const group = employeesByEmail.get(key) ?? [];
    group.push(emp);
    employeesByEmail.set(key, group);
  }
  for (const [email, group] of employeesByEmail.entries()) {
    if (group.length > 1) {
      conflicts.push({
        code: 'AMBIGUOUS_EMPLOYEE_EMAIL',
        message: `Multiple employee records share normalized workEmail "${email}".`,
        details: {
          normalizedEmail: email,
          employeeCodes: group.map((g) => g.employeeCode),
        },
      });
    }
  }

  const usersByEmail = new Map<string, LoadedUser[]>();
  const usersById = new Map<string, LoadedUser>();
  for (const user of users) {
    usersById.set(user.id, user);
    const key = normalizeEmail(user.email);
    const group = usersByEmail.get(key) ?? [];
    group.push(user);
    usersByEmail.set(key, group);
  }
  for (const [email, group] of usersByEmail.entries()) {
    if (group.length > 1) {
      conflicts.push({
        code: 'AMBIGUOUS_USER_EMAIL',
        message: `Multiple user accounts share normalized email "${email}".`,
        details: {
          normalizedEmail: email,
          userIds: group.map((g) => g.id),
        },
      });
    }
  }

  const plannedLinks: PlannedUserEmployeeLink[] = [];
  const alreadyLinked: AlreadyLinkedRecord[] = [];
  const unmatchedEmployees: Array<{
    employeeId: string;
    employeeCode: string;
    workEmail: string;
  }> = [];

  const validRoleSet = new Set<string>(Object.values(RoleCode));
  const allowedRoleSet = new Set<RoleCode>(allowedRoles);

  for (const emp of employees) {
    const key = normalizeEmail(emp.workEmail);
    const empGroup = employeesByEmail.get(key) ?? [];
    const userGroup = usersByEmail.get(key) ?? [];
    if (empGroup.length !== 1 || userGroup.length > 1) {
      continue;
    }
    const matchedUser = userGroup[0] ?? null;

    if (emp.userId !== null) {
      const linkedUser = usersById.get(emp.userId) ?? null;
      if (matchedUser && emp.userId !== matchedUser.id) {
        conflicts.push({
          code: 'EMPLOYEE_LINKED_TO_DIFFERENT_USER',
          message: `Employee ${emp.employeeCode} (${emp.workEmail}) is already linked to a different user (${linkedUser?.email ?? emp.userId}), refusing to overwrite.`,
          details: {
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            currentLinkedUserId: emp.userId,
            matchedEmailUserId: matchedUser.id,
          },
        });
        continue;
      }
      alreadyLinked.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        workEmail: emp.workEmail,
        userId: emp.userId,
        userEmail: linkedUser?.email ?? null,
      });
      continue;
    }

    if (!matchedUser) {
      unmatchedEmployees.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        workEmail: emp.workEmail,
      });
      continue;
    }

    if (matchedUser.employee && matchedUser.employee.id !== emp.id) {
      conflicts.push({
        code: 'USER_ALREADY_LINKED_TO_OTHER_EMPLOYEE',
        message: `User ${matchedUser.email} is already linked to employee ${matchedUser.employee.employeeCode}, refusing to overwrite.`,
        details: {
          userId: matchedUser.id,
          userEmail: matchedUser.email,
          existingEmployeeId: matchedUser.employee.id,
          existingEmployeeCode: matchedUser.employee.employeeCode,
          candidateEmployeeCode: emp.employeeCode,
        },
      });
      continue;
    }

    if (matchedUser.status !== UserStatus.ACTIVE) {
      conflicts.push({
        code: 'INVALID_USER_STATUS',
        message: `User ${matchedUser.email} for ${emp.employeeCode} has status ${matchedUser.status}; expected ACTIVE.`,
        details: {
          userId: matchedUser.id,
          userEmail: matchedUser.email,
          status: matchedUser.status,
          employeeCode: emp.employeeCode,
        },
      });
      continue;
    }

    const rawRoleCodes = matchedUser.userRoles.map((ur) => ur.role.code);
    const allKnown = rawRoleCodes.every((code) => validRoleSet.has(code));
    const roleCodes = rawRoleCodes as RoleCode[];
    const hasAllowedRole = roleCodes.some((code) => allowedRoleSet.has(code));
    const hasDisallowedAdmin =
      roleCodes.includes(RoleCode.SUPER_ADMIN) && !allowedRoleSet.has(RoleCode.SUPER_ADMIN);
    const attendanceCapable = hasAttendancePermission(matchedUser, roleCodes);

    if (
      roleCodes.length === 0 ||
      !allKnown ||
      !hasAllowedRole ||
      hasDisallowedAdmin ||
      !attendanceCapable
    ) {
      conflicts.push({
        code: 'INVALID_USER_ROLE',
        message: `User ${matchedUser.email} roles [${rawRoleCodes.join(', ')}] failed validation for allowedRoles=[${allowedRoles.join(', ')}].`,
        details: {
          userId: matchedUser.id,
          userEmail: matchedUser.email,
          roles: rawRoleCodes,
          allowedRoles,
          employeeCode: emp.employeeCode,
        },
      });
      continue;
    }

    if (
      !normalizeEmail(emp.workEmail).endsWith(`@${expectedDomain}`) ||
      !normalizeEmail(matchedUser.email).endsWith(`@${expectedDomain}`)
    ) {
      conflicts.push({
        code: 'UNEXPECTED_TARGET_DOMAIN',
        message: `Candidate ${emp.employeeCode} (${emp.workEmail}) / ${matchedUser.email} does not belong to expected domain "@${expectedDomain}".`,
        details: {
          employeeCode: emp.employeeCode,
          workEmail: emp.workEmail,
          userEmail: matchedUser.email,
          expectedDomain,
        },
      });
      continue;
    }

    plannedLinks.push({
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      workEmail: emp.workEmail,
      userId: matchedUser.id,
      userEmail: matchedUser.email,
      userRoles: roleCodes,
    });
  }

  const unlinkedUsersWithoutEmployee = users
    .filter((u) => u.employee === null && !employeesByEmail.has(normalizeEmail(u.email)))
    .map((u) => ({
      userId: u.id,
      email: u.email,
      roles: u.userRoles.map((ur) => ur.role.code as RoleCode),
    }));

  return {
    actorUserId,
    targetVerification: {
      expectedDomain,
      devMarkersDetected,
      matchingSuperAdmins,
    },
    plannedLinks,
    alreadyLinked,
    unmatchedEmployees,
    unlinkedUsersWithoutEmployee,
    conflicts,
  };
}

function assertNoConflicts(conflicts: RepairConflict[]): void {
  if (conflicts.length === 0) return;
  const summary = conflicts.map((c) => `[${c.code}] ${c.message}`).join('; ');
  throw new Error(`Repair aborted due to validation/integrity conflicts: ${summary}`);
}

/**
 * Safely repairs missing Employee.userId links by matching Employee.workEmail to
 * User.email (case-insensitively) when both sides are unlinked and unambiguous.
 * Defaults to dry-run mode (read-only); writes occur inside a Serializable
 * transaction only when dryRun === false.
 */
export async function repairUserEmployeeLinks(
  prisma: PrismaClient,
  options: RepairUserEmployeeLinksOptions,
): Promise<RepairUserEmployeeLinksResult> {
  const dryRun = options.dryRun ?? true;
  const allowedRoles = validateAllowedRoles(options.allowedRoles);
  const expectedDomain = normalizeExpectedDomain(options.expectedDomain);

  if (dryRun) {
    const plan = await computeRepairPlan(prisma, allowedRoles, expectedDomain, options.actorEmail);
    assertNoConflicts(plan.conflicts);
    return {
      mode: 'DRY_RUN',
      targetVerification: plan.targetVerification,
      allowedRoles,
      actorUserId: plan.actorUserId,
      plannedCount: plan.plannedLinks.length,
      appliedCount: 0,
      alreadyLinkedCount: plan.alreadyLinked.length,
      plannedLinks: plan.plannedLinks,
      alreadyLinked: plan.alreadyLinked,
      unmatchedEmployees: plan.unmatchedEmployees,
      unlinkedUsersWithoutEmployee: plan.unlinkedUsersWithoutEmployee,
    };
  }

  return prisma.$transaction(
    async (tx) => {
      const plan = await computeRepairPlan(tx, allowedRoles, expectedDomain, options.actorEmail);
      assertNoConflicts(plan.conflicts);

      if (plan.plannedLinks.length === 0) {
        return {
          mode: 'APPLIED',
          targetVerification: plan.targetVerification,
          allowedRoles,
          actorUserId: plan.actorUserId,
          plannedCount: 0,
          appliedCount: 0,
          alreadyLinkedCount: plan.alreadyLinked.length,
          plannedLinks: [],
          alreadyLinked: plan.alreadyLinked,
          unmatchedEmployees: plan.unmatchedEmployees,
          unlinkedUsersWithoutEmployee: plan.unlinkedUsersWithoutEmployee,
        };
      }

      const auditService = new AuditService(tx as unknown as PrismaService);
      let appliedCount = 0;

      for (const link of plan.plannedLinks) {
        const result = await tx.employee.updateMany({
          where: { id: link.employeeId, userId: null },
          data: { userId: link.userId },
        });
        if (result.count !== 1) {
          throw new Error(
            `Expected 1 updated row for ${link.employeeCode}, got ${result.count}; transaction rolled back.`,
          );
        }

        await auditService.log({
          actorUserId: plan.actorUserId,
          action: 'EMPLOYEE_USER_LINKED',
          entityType: 'Employee',
          entityId: link.employeeId,
          beforeState: {
            employeeId: link.employeeId,
            employeeCode: link.employeeCode,
            workEmail: link.workEmail,
            userId: null,
          },
          afterState: {
            employeeId: link.employeeId,
            employeeCode: link.employeeCode,
            workEmail: link.workEmail,
            userId: link.userId,
            userEmail: link.userEmail,
            userRoles: link.userRoles,
            source: 'CLI_REPAIR_USER_EMPLOYEE_LINKS',
          },
          userAgent: 'icms-cli/repair-user-employee-links',
        });

        appliedCount += 1;
      }

      return {
        mode: 'APPLIED',
        targetVerification: plan.targetVerification,
        allowedRoles,
        actorUserId: plan.actorUserId,
        plannedCount: plan.plannedLinks.length,
        appliedCount,
        alreadyLinkedCount: plan.alreadyLinked.length,
        plannedLinks: plan.plannedLinks,
        alreadyLinked: plan.alreadyLinked,
        unmatchedEmployees: plan.unmatchedEmployees,
        unlinkedUsersWithoutEmployee: plan.unlinkedUsersWithoutEmployee,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}
