import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoleCode, SessionAuthState, UserStatus } from '@icms/shared';
import { Prisma } from '@prisma/client';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../mail/mail.service';
import { CryptoService, StoredRecoveryCode } from './crypto.service';
import { MfaPolicyService } from './mfa-policy.service';

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly totpWindow: number;
  private readonly totp: ReturnType<typeof authenticator.clone>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly mfaPolicy: MfaPolicyService,
  ) {
    this.totpWindow = this.config.get<number>('TOTP_WINDOW') ?? 2;
    this.totp = authenticator.clone({
      step: 30,
      digits: 6,
      window: this.totpWindow,
    });
  }

  async login(
    emailInput: string,
    password: string,
    meta: RequestMeta,
  ): Promise<{
    rawToken: string;
    expiresAt: Date;
    authState: SessionAuthState;
    mustChangePassword: boolean;
    mfaRequiredByRole: boolean;
  }> {
    const email = emailInput.trim().toLowerCase();
    const now = new Date();

    const user = await this.prisma.user.findUnique({
      where: { email },
      include: {
        mfaConfiguration: true,
        userRoles: { include: { role: true } },
      },
    });

    if (!user) {
      await this.audit.log({
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        afterState: { email, reason: 'USER_NOT_FOUND' },
        ...meta,
      });
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    if (user.status === UserStatus.DISABLED) {
      throw new UnauthorizedException({
        code: 'ACCOUNT_DISABLED',
        message: 'Account is disabled. Contact administrator.',
      });
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      throw new UnauthorizedException({
        code: 'ACCOUNT_LOCKED',
        message: 'Account temporarily locked due to repeated failed attempts.',
      });
    }

    const validPassword = await this.crypto.verifyPassword(user.passwordHash, password);
    if (!validPassword) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= 5;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockedUntil: shouldLock ? new Date(now.getTime() + 15 * 60 * 1000) : null,
          status: shouldLock ? UserStatus.LOCKED : user.status,
        },
      });
      await this.audit.log({
        actorUserId: user.id,
        action: shouldLock ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        afterState: { failedAttempts: nextAttempts },
        ...meta,
      });
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    const roles = user.userRoles.map((ur) => ur.role.code as RoleCode);
    const mfaRequiredByRole = await this.mfaPolicy.isMfaRequiredForUserRoles(roles);
    const mfaEnabled = Boolean(user.mfaConfiguration?.isEnabled);

    let authState = SessionAuthState.AUTHENTICATED;
    if (mfaEnabled) {
      authState = SessionAuthState.PARTIAL_MFA;
    } else if (mfaRequiredByRole) {
      authState = SessionAuthState.MFA_SETUP_REQUIRED;
    }

    const rawToken = this.crypto.generateOpaqueToken(32);
    const tokenHash = this.crypto.sha256Hex(rawToken);
    const maxDays = this.config.get<number>('SESSION_MAX_DAYS', 7);
    const expiresAt =
      authState === SessionAuthState.AUTHENTICATED
        ? new Date(now.getTime() + maxDays * 24 * 60 * 60 * 1000)
        : new Date(now.getTime() + 15 * 60 * 1000); // 15m window to finish MFA

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
          status: UserStatus.ACTIVE,
          lastLoginAt: now,
        },
      }),
      this.prisma.session.create({
        data: {
          userId: user.id,
          tokenHash,
          authState,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          expiresAt,
          lastActiveAt: now,
        },
      }),
    ]);

    await this.audit.log({
      actorUserId: user.id,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'User',
      entityId: user.id,
      afterState: { authState },
      ...meta,
    });

    return {
      rawToken,
      expiresAt,
      authState,
      mustChangePassword: user.mustChangePassword,
      mfaRequiredByRole,
    };
  }

  async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    await this.prisma.session.update({
      where: { id: auth.sessionId },
      data: { revokedAt: new Date(), revokedReason: 'LOGOUT' },
    });
    await this.audit.log({
      actorUserId: auth.userId,
      action: 'AUTH_LOGOUT',
      entityType: 'Session',
      entityId: auth.sessionId,
      ...meta,
    });
  }

  async changePassword(
    auth: AuthContext,
    currentPassword: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user) throw new NotFoundException('User not found');

    const matches = await this.crypto.verifyPassword(user.passwordHash, currentPassword);
    if (!matches) {
      throw new BadRequestException({
        code: 'INVALID_CURRENT_PASSWORD',
        message: 'Current password is incorrect.',
      });
    }

    const newHash = await this.crypto.hashPassword(newPassword);
    const now = new Date();

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: newHash, mustChangePassword: false },
      }),
      this.prisma.session.updateMany({
        where: { userId: user.id, id: { not: auth.sessionId }, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'PASSWORD_CHANGED' },
      }),
    ]);

    await this.audit.log({
      actorUserId: user.id,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user.id,
      ...meta,
    });
  }

  async forgotPassword(emailInput: string, meta: RequestMeta): Promise<void> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user || user.status === UserStatus.DISABLED) {
      return; // Prevent email enumeration
    }

    const rawToken = this.crypto.generateOpaqueToken(32);
    const tokenHash = this.crypto.sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    const configuredFrontend = this.config.get<string>('FRONTEND_URL')?.trim();
    const firstCorsOrigin = this.config
      .get<string>('CORS_ORIGIN', 'http://localhost:5173')
      .split(',')[0]
      ?.trim();
    const origin = (configuredFrontend || firstCorsOrigin || 'http://localhost:5173').replace(
      /\/+$/,
      '',
    );
    const resetUrl = `${origin}/reset-password?token=${rawToken}`;
    await this.mail.sendPasswordResetEmail(user.email, resetUrl);

    await this.audit.log({
      actorUserId: user.id,
      action: 'AUTH_PASSWORD_RESET_REQUESTED',
      entityType: 'User',
      entityId: user.id,
      ...meta,
    });
  }

  async resetPassword(token: string, newPassword: string, meta: RequestMeta): Promise<void> {
    const tokenHash = this.crypto.sha256Hex(token.trim());
    const now = new Date();

    const resetRecord = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!resetRecord || resetRecord.usedAt !== null || resetRecord.expiresAt <= now) {
      throw new BadRequestException({
        code: 'INVALID_RESET_TOKEN',
        message: 'Password reset token is invalid or expired.',
      });
    }

    const newHash = await this.crypto.hashPassword(newPassword);

    await this.prisma.$transaction([
      this.prisma.passwordResetToken.update({
        where: { id: resetRecord.id },
        data: { usedAt: now },
      }),
      this.prisma.user.update({
        where: { id: resetRecord.userId },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
          status:
            resetRecord.user.status === UserStatus.LOCKED
              ? UserStatus.ACTIVE
              : resetRecord.user.status,
        },
      }),
      this.prisma.session.updateMany({
        where: { userId: resetRecord.userId, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'PASSWORD_RESET' },
      }),
    ]);

    await this.audit.log({
      actorUserId: resetRecord.userId,
      action: 'AUTH_PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: resetRecord.userId,
      ...meta,
    });
  }

  private decryptTotpSecret(encrypted: string): string {
    try {
      return this.crypto.decryptSecret(encrypted);
    } catch {
      throw new InternalServerErrorException({
        code: 'MFA_CONFIG_CORRUPT',
        message: 'MFA configuration cannot be verified. Contact an administrator to reset MFA.',
      });
    }
  }

  private buildSafeTotpDiagnostics(
    mfaConfig: {
      id?: string;
      isEnabled?: boolean;
      totpSecretEncrypted?: string;
      updatedAt?: Date;
    } | null,
    clockDeltaSteps: number | null = null,
  ) {
    return {
      verificationTimestamp: new Date().toISOString(),
      totpConfig: {
        algorithm: 'SHA1',
        digits: 6,
        stepSeconds: 30,
        window: this.totpWindow,
      },
      hasPendingSecret: Boolean(mfaConfig?.totpSecretEncrypted && !mfaConfig?.isEnabled),
      hasStoredSecret: Boolean(mfaConfig?.totpSecretEncrypted),
      mfaConfigId: mfaConfig?.id ?? null,
      enrollmentUpdatedAt:
        mfaConfig?.updatedAt instanceof Date ? mfaConfig.updatedAt.toISOString() : null,
      sameEnrollmentRecord: Boolean(mfaConfig?.id && mfaConfig?.totpSecretEncrypted),
      clockDeltaSteps,
    };
  }

  async setupMfa(
    auth: AuthContext,
  ): Promise<{ otpauthUrl: string; qrCodeDataUrl: string; manualKey: string }> {
    const existing = await this.prisma.mfaConfiguration.findUnique({
      where: { userId: auth.userId },
    });
    if (existing?.isEnabled) {
      throw new BadRequestException({
        code: 'MFA_ALREADY_ENABLED',
        message: 'MFA is already enabled on this account.',
      });
    }

    const secret = this.totp.generateSecret();
    const encrypted = this.crypto.encryptSecret(secret);

    const pendingRecord = await this.prisma.mfaConfiguration.upsert({
      where: { userId: auth.userId },
      create: {
        userId: auth.userId,
        totpSecretEncrypted: encrypted,
        isEnabled: false,
      },
      update: {
        totpSecretEncrypted: encrypted,
        isEnabled: false,
        verifiedAt: null,
        recoveryCodesHash: [],
      },
    });

    this.logger.log(
      JSON.stringify({
        event: 'MFA_PENDING_SETUP_CREATED',
        userId: auth.userId,
        ...this.buildSafeTotpDiagnostics(pendingRecord),
      }),
    );

    const otpauthUrl = this.totp.keyuri(auth.email, 'ICMS', secret);
    let qrCodeDataUrl: string;
    try {
      qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, { type: 'image/png' });
    } catch {
      // Do not leave an enrollment secret active when its QR could not be delivered.
      await this.prisma.mfaConfiguration.deleteMany({
        where: {
          id: pendingRecord.id,
          totpSecretEncrypted: encrypted,
          isEnabled: false,
        },
      });
      this.logger.error(JSON.stringify({ event: 'MFA_QR_GENERATION_FAILED', userId: auth.userId }));
      throw new InternalServerErrorException({
        code: 'MFA_QR_GENERATION_FAILED',
        message: 'Could not generate the authenticator QR code. Please try setup again.',
      });
    }

    return {
      otpauthUrl,
      qrCodeDataUrl,
      manualKey: secret,
    };
  }

  async enableMfa(
    auth: AuthContext,
    code: string,
    meta: RequestMeta,
  ): Promise<{ recoveryCodes: string[] }> {
    const mfaConfig = await this.prisma.mfaConfiguration.findUnique({
      where: { userId: auth.userId },
    });
    if (!mfaConfig) {
      this.logger.warn(
        JSON.stringify({
          event: 'MFA_ENABLE_MISSING_PENDING',
          userId: auth.userId,
          ...this.buildSafeTotpDiagnostics(null),
        }),
      );
      throw new BadRequestException({
        code: 'MFA_NOT_INITIALIZED',
        message: 'Run MFA setup before enabling.',
      });
    }
    if (mfaConfig.isEnabled) {
      throw new BadRequestException({
        code: 'MFA_ALREADY_ENABLED',
        message: 'MFA is already enabled.',
      });
    }

    const secret = this.decryptTotpSecret(mfaConfig.totpSecretEncrypted);
    const clockDeltaSteps = this.totp.checkDelta(code.replace(/\s+/g, ''), secret);
    const diagnostics = this.buildSafeTotpDiagnostics(mfaConfig, clockDeltaSteps);

    if (clockDeltaSteps === null) {
      this.logger.warn(
        JSON.stringify({
          event: 'MFA_ENABLE_FAILED',
          userId: auth.userId,
          ...diagnostics,
        }),
      );
      await this.audit.log({
        actorUserId: auth.userId,
        action: 'AUTH_MFA_ENABLE_FAILED',
        entityType: 'User',
        entityId: auth.userId,
        afterState: diagnostics,
        ...meta,
      });
      throw new BadRequestException({
        code: 'INVALID_MFA_CODE',
        message: 'Invalid verification code.',
      });
    }

    this.logger.log(
      JSON.stringify({
        event: 'MFA_ENABLE_VERIFIED',
        userId: auth.userId,
        ...diagnostics,
      }),
    );

    const { plaintext, stored } = this.crypto.generateRecoveryCodes(8);
    const now = new Date();
    const maxDays = this.config.get<number>('SESSION_MAX_DAYS', 7);
    const extendedExpiry = new Date(now.getTime() + maxDays * 24 * 60 * 60 * 1000);

    await this.prisma.$transaction([
      this.prisma.mfaConfiguration.update({
        where: { userId: auth.userId },
        data: {
          isEnabled: true,
          verifiedAt: now,
          recoveryCodesHash: stored as unknown as Prisma.InputJsonValue,
        },
      }),
      this.prisma.session.update({
        where: { id: auth.sessionId },
        data: {
          authState: SessionAuthState.AUTHENTICATED,
          expiresAt: extendedExpiry,
        },
      }),
    ]);

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'AUTH_MFA_ENABLED',
      entityType: 'User',
      entityId: auth.userId,
      afterState: { mfaConfigId: mfaConfig.id, clockDeltaSteps },
      ...meta,
    });

    return { recoveryCodes: plaintext };
  }

  async verifyMfa(
    auth: AuthContext,
    input: { code?: string; recoveryCode?: string },
    meta: RequestMeta,
  ): Promise<void> {
    if (!input.code && !input.recoveryCode) {
      throw new BadRequestException({
        code: 'MFA_TOKEN_REQUIRED',
        message: 'Provide either a 6-digit TOTP code or a recovery code.',
      });
    }

    const mfaConfig = await this.prisma.mfaConfiguration.findUnique({
      where: { userId: auth.userId },
    });
    if (!mfaConfig || !mfaConfig.isEnabled) {
      throw new BadRequestException({
        code: 'MFA_NOT_ENABLED',
        message: 'MFA is not enabled on this account.',
      });
    }

    let verified = false;
    let clockDeltaSteps: number | null = null;
    let updatedRecoveryCodes: StoredRecoveryCode[] | null = null;

    if (input.code) {
      const secret = this.decryptTotpSecret(mfaConfig.totpSecretEncrypted);
      clockDeltaSteps = this.totp.checkDelta(input.code.replace(/\s+/g, ''), secret);
      verified = clockDeltaSteps !== null;
      this.logger.log(
        JSON.stringify({
          event: verified ? 'MFA_VERIFY_SUCCEEDED' : 'MFA_VERIFY_FAILED',
          userId: auth.userId,
          ...this.buildSafeTotpDiagnostics(mfaConfig, clockDeltaSteps),
        }),
      );
    } else if (input.recoveryCode) {
      const stored = (mfaConfig.recoveryCodesHash as unknown as StoredRecoveryCode[]) ?? [];
      const result = this.crypto.consumeRecoveryCode(input.recoveryCode, stored);
      verified = result.matched;
      if (result.matched) {
        updatedRecoveryCodes = result.updated;
      }
    }

    if (!verified) {
      await this.audit.log({
        actorUserId: auth.userId,
        action: 'AUTH_MFA_VERIFY_FAILED',
        entityType: 'User',
        entityId: auth.userId,
        afterState: this.buildSafeTotpDiagnostics(mfaConfig, clockDeltaSteps),
        ...meta,
      });
      throw new UnauthorizedException({
        code: 'INVALID_MFA_CODE',
        message: 'Invalid MFA or recovery code.',
      });
    }

    const now = new Date();
    const maxDays = this.config.get<number>('SESSION_MAX_DAYS', 7);
    const extendedExpiry = new Date(now.getTime() + maxDays * 24 * 60 * 60 * 1000);

    await this.prisma.$transaction([
      ...(updatedRecoveryCodes
        ? [
            this.prisma.mfaConfiguration.update({
              where: { userId: auth.userId },
              data: { recoveryCodesHash: updatedRecoveryCodes as unknown as Prisma.InputJsonValue },
            }),
          ]
        : []),
      this.prisma.session.update({
        where: { id: auth.sessionId },
        data: {
          authState: SessionAuthState.AUTHENTICATED,
          expiresAt: extendedExpiry,
        },
      }),
    ]);

    await this.audit.log({
      actorUserId: auth.userId,
      action: updatedRecoveryCodes ? 'AUTH_MFA_RECOVERY_USED' : 'AUTH_MFA_VERIFIED',
      entityType: 'User',
      entityId: auth.userId,
      ...meta,
    });
  }

  async disableMfa(
    auth: AuthContext,
    currentPassword: string,
    code: string,
    meta: RequestMeta,
  ): Promise<void> {
    if (auth.mfaRequiredByRole) {
      throw new ForbiddenException({
        code: 'MFA_MANDATORY_FOR_ROLE',
        message: 'MFA is mandatory under the active MFA policy and cannot be disabled.',
      });
    }

    const user = await this.prisma.user.findUnique({
      where: { id: auth.userId },
      include: { mfaConfiguration: true },
    });
    if (!user || !user.mfaConfiguration?.isEnabled) {
      throw new BadRequestException({
        code: 'MFA_NOT_ENABLED',
        message: 'MFA is not currently enabled.',
      });
    }

    const passOk = await this.crypto.verifyPassword(user.passwordHash, currentPassword);
    if (!passOk) {
      throw new BadRequestException({
        code: 'INVALID_CURRENT_PASSWORD',
        message: 'Current password is incorrect.',
      });
    }

    const secret = this.decryptTotpSecret(user.mfaConfiguration.totpSecretEncrypted);
    if (!this.totp.verify({ token: code.replace(/\s+/g, ''), secret })) {
      throw new BadRequestException({
        code: 'INVALID_MFA_CODE',
        message: 'Invalid TOTP verification code.',
      });
    }

    await this.prisma.mfaConfiguration.delete({
      where: { userId: auth.userId },
    });

    await this.audit.log({
      actorUserId: auth.userId,
      action: 'AUTH_MFA_DISABLED',
      entityType: 'User',
      entityId: auth.userId,
      ...meta,
    });
  }

  async listOwnSessions(auth: AuthContext) {
    const now = new Date();
    const sessions = await this.prisma.session.findMany({
      where: {
        userId: auth.userId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { lastActiveAt: 'desc' },
      select: {
        id: true,
        authState: true,
        ipAddress: true,
        userAgent: true,
        lastActiveAt: true,
        expiresAt: true,
        createdAt: true,
      },
    });
    return sessions.map((s) => ({ ...s, isCurrent: s.id === auth.sessionId }));
  }

  async revokeOwnSession(auth: AuthContext, sessionId: string, meta: RequestMeta): Promise<void> {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== auth.userId) {
      throw new NotFoundException('Session not found.');
    }
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date(), revokedReason: 'USER_REVOKED' },
    });
    await this.audit.log({
      actorUserId: auth.userId,
      action: 'AUTH_SESSION_REVOKED',
      entityType: 'Session',
      entityId: sessionId,
      ...meta,
    });
  }
}
