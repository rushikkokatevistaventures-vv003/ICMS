import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { PermissionKey, RoleCode, SessionAuthState, UserStatus } from '@icms/shared';
import { createHash } from 'node:crypto';
import { MfaPolicyService } from '../../modules/auth/mfa-policy.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ALLOWED_MFA_STATES_KEY } from '../decorators/allow-mfa-states.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AuthenticatedRequest } from '../types/auth-context';

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mfaPolicy: MfaPolicyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const cookieName = this.config.get<string>('SESSION_COOKIE_NAME', 'icms_sid');
    const rawToken = request.cookies?.[cookieName] as string | undefined;

    if (!rawToken) {
      throw new UnauthorizedException({
        code: 'SESSION_MISSING',
        message: 'Authentication required.',
      });
    }

    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            mfaConfiguration: true,
            employee: true,
            userRoles: {
              include: {
                role: {
                  include: {
                    rolePermissions: {
                      include: {
                        permission: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const now = new Date();
    const idleHours = this.config.get<number>('SESSION_IDLE_HOURS', 12);
    const idleCutoff = new Date(now.getTime() - idleHours * 60 * 60 * 1000);

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      session.lastActiveAt < idleCutoff
    ) {
      throw new UnauthorizedException({
        code: 'SESSION_INVALID',
        message: 'Session has expired or been revoked.',
      });
    }

    if (session.user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException({
        code: 'ACCOUNT_INACTIVE',
        message: 'User account is locked or disabled.',
      });
    }

    const roles = session.user.userRoles.map((ur) => ur.role.code as RoleCode);
    const permissionSet = new Set<PermissionKey>();
    for (const ur of session.user.userRoles) {
      for (const rp of ur.role.rolePermissions) {
        permissionSet.add(rp.permission.key as PermissionKey);
      }
    }

    const mfaEnabled = Boolean(session.user.mfaConfiguration?.isEnabled);
    const mfaRequiredByRole = await this.mfaPolicy.isMfaRequiredForUserRoles(roles);
    const authState = session.authState as SessionAuthState;

    request.auth = {
      userId: session.user.id,
      sessionId: session.id,
      email: session.user.email,
      authState,
      mustChangePassword: session.user.mustChangePassword,
      mfaEnabled,
      mfaRequiredByRole,
      roles,
      permissions: Array.from(permissionSet),
      employeeId: session.user.employee?.id ?? null,
      employeeCode: session.user.employee?.employeeCode ?? null,
      fullName: session.user.employee?.fullName ?? null,
    };

    const allowedStates = this.reflector.getAllAndOverride<SessionAuthState[]>(
      ALLOWED_MFA_STATES_KEY,
      [context.getHandler(), context.getClass()],
    ) ?? [SessionAuthState.AUTHENTICATED];

    if (!allowedStates.includes(authState)) {
      throw new ForbiddenException({
        code:
          authState === SessionAuthState.MFA_SETUP_REQUIRED
            ? 'MFA_SETUP_REQUIRED'
            : 'MFA_VERIFICATION_REQUIRED',
        message:
          authState === SessionAuthState.MFA_SETUP_REQUIRED
            ? 'MFA setup is mandatory for your role before accessing this resource.'
            : 'MFA verification is required to complete sign-in.',
      });
    }

    // Throttle lastActiveAt writes to once per 60 seconds
    if (now.getTime() - session.lastActiveAt.getTime() > 60_000) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { lastActiveAt: now },
      });
    }

    return true;
  }
}
