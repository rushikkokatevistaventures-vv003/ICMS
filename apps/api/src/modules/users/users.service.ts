import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RoleCode, UserStatus } from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../auth/crypto.service';
import { MfaPolicyService } from '../auth/mfa-policy.service';
import { CreateUserDto, UpdateMfaPolicyDto } from './dto/users.dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly mfaPolicy: MfaPolicyService,
  ) {}

  async listUsers() {
    const users = await this.prisma.user.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        email: true,
        status: true,
        mustChangePassword: true,
        lastLoginAt: true,
        createdAt: true,
        mfaConfiguration: {
          select: { isEnabled: true, verifiedAt: true },
        },
        employee: {
          select: { id: true, employeeCode: true, fullName: true, employmentType: true },
        },
        userRoles: {
          include: {
            role: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });

    return users.map((u) => ({
      id: u.id,
      email: u.email,
      status: u.status,
      mustChangePassword: u.mustChangePassword,
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
      mfaEnabled: Boolean(u.mfaConfiguration?.isEnabled),
      employee: u.employee,
      roles: u.userRoles.map((ur) => ur.role),
    }));
  }

  async createUser(actor: AuthContext, dto: CreateUserDto) {
    const email = dto.email.trim().toLowerCase();

    const existing = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    });
    if (existing) {
      throw new ConflictException({
        code: 'EMAIL_EXISTS',
        message: 'A user account with this email already exists.',
      });
    }

    const roles = await this.prisma.role.findMany({
      where: { id: { in: dto.roleIds } },
    });
    if (roles.length !== dto.roleIds.length) {
      throw new BadRequestException({
        code: 'INVALID_ROLE_IDS',
        message: 'One or more roleIds are invalid.',
      });
    }

    const passwordHash = await this.crypto.hashPassword(dto.temporaryPassword);

    try {
      const outcome = await this.prisma.$transaction(
        async (tx) => {
          const dupInTx = await tx.user.findFirst({
            where: { email: { equals: email, mode: 'insensitive' } },
          });
          if (dupInTx) {
            throw new ConflictException({
              code: 'EMAIL_EXISTS',
              message: 'A user account with this email already exists.',
            });
          }

          let targetEmployee: {
            id: string;
            employeeCode: string;
            fullName: string;
            workEmail: string;
            userId: string | null;
          } | null = null;
          let linkOutcome: 'LINKED' | 'NO_MATCH' | 'SKIPPED_AMBIGUOUS' | 'SKIPPED_ALREADY_LINKED' =
            'NO_MATCH';
          let linkSource: 'EXPLICIT_ON_USER_CREATE' | 'AUTO_LINK_ON_USER_CREATE' | null = null;

          if (dto.employeeId) {
            const emp = await tx.employee.findUnique({
              where: { id: dto.employeeId },
              select: {
                id: true,
                employeeCode: true,
                fullName: true,
                workEmail: true,
                userId: true,
              },
            });
            if (!emp) {
              throw new NotFoundException('Linked employee record not found.');
            }
            if (emp.userId) {
              throw new ConflictException({
                code: 'EMPLOYEE_ALREADY_LINKED',
                message: 'Employee already has a linked user account.',
              });
            }
            targetEmployee = emp;
            linkOutcome = 'LINKED';
            linkSource = 'EXPLICIT_ON_USER_CREATE';
          } else {
            const matchingEmployees = await tx.employee.findMany({
              where: { workEmail: { equals: email, mode: 'insensitive' } },
              select: {
                id: true,
                employeeCode: true,
                fullName: true,
                workEmail: true,
                userId: true,
              },
            });
            if (matchingEmployees.length === 1) {
              const candidate = matchingEmployees[0]!;
              if (candidate.userId === null) {
                targetEmployee = candidate;
                linkOutcome = 'LINKED';
                linkSource = 'AUTO_LINK_ON_USER_CREATE';
              } else {
                linkOutcome = 'SKIPPED_ALREADY_LINKED';
              }
            } else if (matchingEmployees.length > 1) {
              linkOutcome = 'SKIPPED_AMBIGUOUS';
            }
          }

          const user = await tx.user.create({
            data: {
              email,
              passwordHash,
              mustChangePassword: true,
              userRoles: {
                create: dto.roleIds.map((roleId) => ({
                  roleId,
                  assignedById: actor.userId,
                })),
              },
            },
            select: {
              id: true,
              email: true,
              status: true,
              mustChangePassword: true,
              createdAt: true,
            },
          });

          if (targetEmployee) {
            const linked = await tx.employee.updateMany({
              where: { id: targetEmployee.id, userId: null },
              data: { userId: user.id },
            });
            if (linked.count !== 1) {
              throw new ConflictException({
                code: 'EMPLOYEE_ALREADY_LINKED',
                message: 'Employee was linked concurrently to another user account.',
              });
            }
          }

          const audit = new AuditService(tx as unknown as PrismaService);
          await audit.log({
            actorUserId: actor.userId,
            action: 'USER_PROVISIONED',
            entityType: 'User',
            entityId: user.id,
            afterState: {
              email: user.email,
              roleIds: dto.roleIds,
              employeeId: targetEmployee?.id ?? null,
              linkOutcome,
            },
          });

          if (targetEmployee && linkSource) {
            await audit.log({
              actorUserId: actor.userId,
              action: 'EMPLOYEE_USER_LINKED',
              entityType: 'Employee',
              entityId: targetEmployee.id,
              beforeState: {
                employeeId: targetEmployee.id,
                employeeCode: targetEmployee.employeeCode,
                workEmail: targetEmployee.workEmail,
                userId: null,
              },
              afterState: {
                employeeId: targetEmployee.id,
                employeeCode: targetEmployee.employeeCode,
                workEmail: targetEmployee.workEmail,
                userId: user.id,
                userEmail: user.email,
                userRoles: roles.map((r) => r.code),
                source: linkSource,
              },
            });
          }

          return {
            ...user,
            linkedEmployee: targetEmployee
              ? {
                  id: targetEmployee.id,
                  employeeCode: targetEmployee.employeeCode,
                  fullName: targetEmployee.fullName,
                  workEmail: targetEmployee.workEmail,
                }
              : null,
            linkOutcome,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

      return outcome;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({
          code: 'USER_CREATE_CONFLICT',
          message: 'Concurrent modification or duplicate email / employee link detected.',
        });
      }
      throw err;
    }
  }

  async updateStatus(actor: AuthContext, userId: string, status: UserStatus) {
    if (actor.userId === userId && status !== UserStatus.ACTIVE) {
      throw new BadRequestException({
        code: 'CANNOT_DISABLE_SELF',
        message: 'Administrators cannot lock or disable their own account.',
      });
    }

    const target = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!target) throw new NotFoundException('User not found.');

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id: userId },
        data: {
          status,
          failedLoginAttempts: status === UserStatus.ACTIVE ? 0 : target.failedLoginAttempts,
          lockedUntil: status === UserStatus.ACTIVE ? null : target.lockedUntil,
        },
        select: { id: true, email: true, status: true },
      });

      if (status !== UserStatus.ACTIVE) {
        await tx.session.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now, revokedReason: 'ADMIN_STATUS_CHANGED' },
        });
      }

      return u;
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'USER_STATUS_UPDATED',
      entityType: 'User',
      entityId: userId,
      beforeState: { status: target.status },
      afterState: { status },
    });

    return updated;
  }

  async updateRoles(actor: AuthContext, userId: string, roleIds: string[]) {
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { userRoles: { include: { role: true } } },
    });
    if (!target) throw new NotFoundException('User not found.');

    const roles = await this.prisma.role.findMany({
      where: { id: { in: roleIds } },
    });
    if (roles.length !== roleIds.length) {
      throw new BadRequestException({
        code: 'INVALID_ROLE_IDS',
        message: 'One or more roleIds are invalid.',
      });
    }

    if (actor.userId === userId && !roles.some((r) => r.code === RoleCode.SUPER_ADMIN)) {
      throw new BadRequestException({
        code: 'CANNOT_REVOKE_OWN_SUPER_ADMIN',
        message: 'Super Admin cannot remove their own SUPER_ADMIN role.',
      });
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.userRole.deleteMany({ where: { userId } }),
      this.prisma.userRole.createMany({
        data: roleIds.map((roleId) => ({
          userId,
          roleId,
          assignedById: actor.userId,
        })),
      }),
      this.prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'ROLE_CHANGED' },
      }),
    ]);

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'USER_ROLES_UPDATED',
      entityType: 'User',
      entityId: userId,
      beforeState: { roles: target.userRoles.map((ur) => ur.role.code) },
      afterState: { roles: roles.map((r) => r.code) },
    });

    return { userId, roles: roles.map((r) => ({ id: r.id, code: r.code, name: r.name })) };
  }

  async revokeAllSessions(actor: AuthContext, userId: string) {
    const target = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!target) throw new NotFoundException('User not found.');

    const result = await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'ADMIN_REVOKED' },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'USER_SESSIONS_REVOKED',
      entityType: 'User',
      entityId: userId,
      afterState: { revokedCount: result.count },
    });

    return { revokedCount: result.count };
  }

  /**
   * Administrative MFA recovery reset: clears existing TOTP secret and recovery codes,
   * revokes all active sessions for the user, and forces mandatory re-enrollment on next sign-in.
   */
  async resetUserMfa(actor: AuthContext, userId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        mfaConfiguration: { select: { id: true, isEnabled: true } },
        userRoles: { include: { role: { select: { code: true } } } },
      },
    });
    if (!target) throw new NotFoundException('User not found.');

    const now = new Date();
    const [deletedMfa, revokedSessions] = await this.prisma.$transaction([
      this.prisma.mfaConfiguration.deleteMany({ where: { userId } }),
      this.prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'ADMIN_MFA_RESET' },
      }),
    ]);

    const roles = target.userRoles.map((ur) => ur.role.code as RoleCode);
    const mfaSetupRequiredOnNextLogin = await this.mfaPolicy.isMfaRequiredForUserRoles(roles);

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'USER_MFA_RESET',
      entityType: 'User',
      entityId: userId,
      beforeState: { mfaWasEnabled: Boolean(target.mfaConfiguration?.isEnabled) },
      afterState: {
        mfaCleared: deletedMfa.count > 0,
        revokedSessions: revokedSessions.count,
        mfaSetupRequiredOnNextLogin,
      },
    });

    return {
      userId,
      reset: true,
      revokedSessions: revokedSessions.count,
      mfaSetupRequiredOnNextLogin,
    };
  }

  getMfaPolicy() {
    return this.mfaPolicy.getEffectivePolicy();
  }

  async updateMfaPolicy(actor: AuthContext, dto: UpdateMfaPolicyDto) {
    const { before, after } = await this.mfaPolicy.updateCompanyPolicy(actor.userId, {
      mode: dto.mode,
      mandatoryRoles: dto.mandatoryRoles,
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'COMPANY_MFA_POLICY_UPDATED',
      entityType: 'CompanySetting',
      entityId: 'security.mfa_policy',
      beforeState: before,
      afterState: { mode: after.mode, mandatoryRoles: after.mandatoryRoles },
    });

    return after;
  }

  async listRoles() {
    const roles = await this.prisma.role.findMany({
      orderBy: { code: 'asc' },
      include: {
        rolePermissions: {
          include: {
            permission: { select: { id: true, key: true, module: true, description: true } },
          },
        },
      },
    });

    return roles.map((role) => ({
      id: role.id,
      code: role.code,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      permissions: role.rolePermissions.map((rp) => rp.permission),
    }));
  }
}
