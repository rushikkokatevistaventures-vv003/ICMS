import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoleCode, SessionAuthState } from '@icms/shared';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../mail/mail.service';
import { AuthService } from './auth.service';
import { CryptoService } from './crypto.service';
import { MfaPolicyService } from './mfa-policy.service';

describe('AuthService TOTP Enrollment & Verification (Deterministic Clock)', () => {
  const DETERMINISTIC_TEST_SECRET = 'JBSWY3DPEHPK3PXP';
  const FIXED_EPOCH_MS = Date.UTC(2026, 11, 14, 11, 0, 25); // :25s within 30s window

  let mfaStore: Record<string, unknown> | null = null;
  const upsertedMfaSecrets: string[] = [];
  let companyMfaSetting: Record<string, unknown> | null = null;
  let sessionStore: Record<string, unknown> = {};
  const auditLogs: Array<Record<string, unknown>> = [];
  let nodeEnvValue = 'development';
  let mfaEnforcementMode: string | undefined;
  let adminPasswordHash = '';

  const mockConfig = {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'NODE_ENV') return nodeEnvValue;
      if (key === 'MFA_ENFORCEMENT_MODE') return mfaEnforcementMode ?? fallback;
      if (key === 'MFA_ENCRYPTION_KEY') {
        return 'test-mfa-encryption-key-minimum-32-characters';
      }
      if (key === 'SESSION_MAX_DAYS') return 7;
      if (key === 'TOTP_WINDOW') return 2;
      return fallback;
    }),
  } as unknown as ConfigService;

  const cryptoService = new CryptoService(mockConfig);
  const mockAudit = {
    log: jest.fn(async (entry: Record<string, unknown>) => {
      auditLogs.push(entry);
    }),
  } as unknown as AuditService;

  const mockMail = {} as MailService;

  const mockPrisma = {
    $transaction: jest.fn(async (arg: unknown) => {
      if (Array.isArray(arg)) return Promise.all(arg);
      return arg;
    }),
    companySetting: {
      findUnique: jest.fn(async () => companyMfaSetting),
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { email?: string } }) => {
        if (where.email !== 'dev-admin@icms.local') return null;
        return {
          id: 'user-super-admin-1',
          email: 'dev-admin@icms.local',
          passwordHash: adminPasswordHash,
          status: 'ACTIVE',
          failedLoginAttempts: 0,
          lockedUntil: null,
          mustChangePassword: false,
          mfaConfiguration: mfaStore,
          userRoles: [{ role: { code: RoleCode.SUPER_ADMIN } }],
        };
      }),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    },
    mfaConfiguration: {
      findUnique: jest.fn(async () => mfaStore),
      upsert: jest.fn(
        async ({
          create,
          update,
        }: {
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          const now = new Date(Date.now());
          mfaStore = mfaStore
            ? { ...mfaStore, ...update, updatedAt: now }
            : { id: 'mfa-pending-1', ...create, updatedAt: now };
          upsertedMfaSecrets.push(mfaStore.totpSecretEncrypted as string);
          return mfaStore;
        },
      ),
      deleteMany: jest.fn(
        async ({
          where,
        }: {
          where: { id: string; totpSecretEncrypted: string; isEnabled: boolean };
        }) => {
          if (
            mfaStore?.id === where.id &&
            mfaStore?.totpSecretEncrypted === where.totpSecretEncrypted &&
            mfaStore?.isEnabled === where.isEnabled
          ) {
            mfaStore = null;
            return { count: 1 };
          }
          return { count: 0 };
        },
      ),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        mfaStore = { ...mfaStore, ...data, updatedAt: new Date(Date.now()) };
        return mfaStore;
      }),
    },
    session: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        sessionStore = { id: 'sess-1', ...data };
        return sessionStore;
      }),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        sessionStore = { ...sessionStore, ...data };
        return sessionStore;
      }),
    },
  } as unknown as PrismaService;

  const mfaPolicyService = new MfaPolicyService(mockPrisma, mockConfig);

  const authCtx: AuthContext = {
    userId: 'user-super-admin-1',
    sessionId: 'sess-1',
    email: 'dev-admin@icms.local',
    authState: SessionAuthState.MFA_SETUP_REQUIRED,
    mustChangePassword: false,
    mfaEnabled: false,
    mfaRequiredByRole: true,
    roles: [RoleCode.SUPER_ADMIN],
    permissions: [],
    employeeId: 'emp-1',
    employeeCode: 'DEV-EMP-001',
    fullName: 'Super Admin',
  };

  let dateNowSpy: jest.SpyInstance<number, []>;
  let authService: AuthService;
  let logMessages: string[] = [];

  beforeAll(async () => {
    adminPasswordHash = await cryptoService.hashPassword('DevOnlyPass#2026!');
  });

  beforeEach(() => {
    nodeEnvValue = 'development';
    mfaEnforcementMode = undefined;
    companyMfaSetting = null;
    mfaStore = null;
    upsertedMfaSecrets.length = 0;
    (mockPrisma.mfaConfiguration.deleteMany as jest.Mock).mockClear();
    sessionStore = { id: 'sess-1', authState: SessionAuthState.MFA_SETUP_REQUIRED };
    auditLogs.length = 0;
    logMessages = [];

    dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(FIXED_EPOCH_MS);
    jest.spyOn(Logger.prototype, 'log').mockImplementation((msg: unknown) => {
      logMessages.push(String(msg));
    });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((msg: unknown) => {
      logMessages.push(String(msg));
    });
    jest.spyOn(Logger.prototype, 'error').mockImplementation((msg: unknown) => {
      logMessages.push(String(msg));
    });

    authService = new AuthService(
      mockPrisma,
      mockConfig,
      cryptoService,
      mockAudit,
      mockMail,
      mfaPolicyService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('encodes/decodes Base32 TOTP secret, builds valid SHA1 otpauth URI, and persists pending enrollment without secrets in logs', async () => {
    const genSpy = jest
      .spyOn(authenticator.clone().constructor.prototype, 'generateSecret')
      .mockReturnValue(DETERMINISTIC_TEST_SECRET);

    const setup = await authService.setupMfa(authCtx);
    genSpy.mockRestore();

    expect(setup.manualKey).toBe(DETERMINISTIC_TEST_SECRET);
    expect(setup.qrCodeDataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const uri = new URL(setup.otpauthUrl);
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.searchParams.get('secret')).toBe(DETERMINISTIC_TEST_SECRET);
    expect(uri.searchParams.get('algorithm')).toBe('SHA1');
    expect(uri.searchParams.get('digits')).toBe('6');
    expect(uri.searchParams.get('period')).toBe('30');
    expect(uri.searchParams.get('issuer')).toBe('ICMS');

    // Stored encrypted secret is pending (isEnabled: false) and decrypts identically
    expect(mfaStore).not.toBeNull();
    expect(mfaStore?.isEnabled).toBe(false);
    expect(cryptoService.decryptSecret(mfaStore?.totpSecretEncrypted as string)).toBe(
      DETERMINISTIC_TEST_SECRET,
    );

    // Safe logs never contain the plaintext secret or otpauth URI
    expect(logMessages.join('\n')).not.toContain(DETERMINISTIC_TEST_SECRET);
    expect(logMessages.join('\n')).toContain('MFA_PENDING_SETUP_CREATED');
  });

  it('deletes only the exact pending setup when QR generation fails', async () => {
    const qrSpy = jest
      .spyOn(QRCode, 'toDataURL')
      .mockImplementation(() => Promise.reject(new Error('private QR error')));

    await expect(authService.setupMfa(authCtx)).rejects.toMatchObject({
      response: {
        code: 'MFA_QR_GENERATION_FAILED',
        message: 'Could not generate the authenticator QR code. Please try setup again.',
      },
    });
    expect(mockPrisma.mfaConfiguration.deleteMany).toHaveBeenCalledWith({
      where: {
        id: 'mfa-pending-1',
        totpSecretEncrypted: upsertedMfaSecrets[0],
        isEnabled: false,
      },
    });
    expect(mfaStore).toBeNull();
    expect(logMessages.join('\n')).not.toContain('private QR error');
    qrSpy.mockRestore();
  });

  it('preserves an enabled enrollment when QR generation fails', async () => {
    const qrSpy = jest.spyOn(QRCode, 'toDataURL').mockImplementation(async () => {
      mfaStore = { ...mfaStore, isEnabled: true };
      throw new Error('private QR error');
    });

    await expect(authService.setupMfa(authCtx)).rejects.toMatchObject({
      response: { code: 'MFA_QR_GENERATION_FAILED' },
    });

    expect(mockPrisma.mfaConfiguration.deleteMany).toHaveBeenCalledWith({
      where: {
        id: 'mfa-pending-1',
        totpSecretEncrypted: upsertedMfaSecrets[0],
        isEnabled: false,
      },
    });
    expect(mfaStore?.isEnabled).toBe(true);
    qrSpy.mockRestore();
  });

  it('preserves a different enrollment secret when QR generation fails', async () => {
    const qrSpy = jest.spyOn(QRCode, 'toDataURL').mockImplementation(async () => {
      mfaStore = { ...mfaStore, totpSecretEncrypted: 'concurrent-enrollment-secret' };
      throw new Error('private QR error');
    });

    await expect(authService.setupMfa(authCtx)).rejects.toMatchObject({
      response: { code: 'MFA_QR_GENERATION_FAILED' },
    });

    expect(mfaStore?.totpSecretEncrypted).toBe('concurrent-enrollment-secret');
    expect(mockPrisma.mfaConfiguration.deleteMany).toHaveBeenCalledWith({
      where: {
        id: 'mfa-pending-1',
        totpSecretEncrypted: upsertedMfaSecrets[0],
        isEnabled: false,
      },
    });
    expect(logMessages.join('\n')).not.toContain('private QR error');
    qrSpy.mockRestore();
  });

  it('cannot remove a successfully enabled concurrent enrollment after another setup QR fails', async () => {
    const qrResults: Array<{
      resolve: (dataUrl: string) => void;
      reject: (error: Error) => void;
    }> = [];
    const qrSpy = jest.spyOn(QRCode, 'toDataURL').mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          qrResults.push({ resolve, reject });
        }),
    );
    const secretSpy = jest
      .spyOn(authenticator.clone().constructor.prototype, 'generateSecret')
      .mockReturnValueOnce(DETERMINISTIC_TEST_SECRET)
      .mockReturnValueOnce('KRUGS4ZANFZSAYJA');

    const firstSetup = authService.setupMfa(authCtx);
    const secondSetup = authService.setupMfa(authCtx);
    await new Promise((resolve) => setImmediate(resolve));
    expect(qrResults).toHaveLength(2);

    qrResults[1]!.resolve('data:image/png;base64,second-enrollment');
    const secondResult = await secondSetup;
    expect(secondResult.manualKey).toBe('KRUGS4ZANFZSAYJA');

    const validCode = authenticator
      .clone({ epoch: FIXED_EPOCH_MS })
      .generate(secondResult.manualKey);
    await authService.enableMfa(authCtx, validCode, {
      ipAddress: '127.0.0.1',
      userAgent: 'jest',
    });
    expect(mfaStore?.isEnabled).toBe(true);

    qrResults[0]!.reject(new Error('private QR error'));
    await expect(firstSetup).rejects.toMatchObject({
      response: { code: 'MFA_QR_GENERATION_FAILED' },
    });

    expect(mfaStore?.isEnabled).toBe(true);
    expect(mfaStore?.totpSecretEncrypted).toBeTruthy();
    expect(mockPrisma.mfaConfiguration.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.mfaConfiguration.deleteMany).toHaveBeenCalledWith({
      where: {
        id: 'mfa-pending-1',
        totpSecretEncrypted: upsertedMfaSecrets[0],
        isEnabled: false,
      },
    });
    expect(logMessages.join('\n')).not.toContain('private QR error');
    secretSpy.mockRestore();
    qrSpy.mockRestore();
  });

  it('activates pending MFA once for a valid deterministic TOTP code and upgrades session', async () => {
    const encrypted = cryptoService.encryptSecret(DETERMINISTIC_TEST_SECRET);
    mfaStore = {
      id: 'mfa-pending-1',
      userId: authCtx.userId,
      totpSecretEncrypted: encrypted,
      isEnabled: false,
      updatedAt: new Date(FIXED_EPOCH_MS),
    };

    const validCode = authenticator
      .clone({ epoch: FIXED_EPOCH_MS })
      .generate(DETERMINISTIC_TEST_SECRET);
    const result = await authService.enableMfa(authCtx, validCode, {
      ipAddress: '127.0.0.1',
      userAgent: 'jest',
    });

    expect(result.recoveryCodes).toHaveLength(8);
    expect(mfaStore?.isEnabled).toBe(true);
    expect(sessionStore.authState).toBe(SessionAuthState.AUTHENTICATED);

    // Log must record safe diagnostics without exposing OTP or secret
    const joinedLogs = logMessages.join('\n');
    expect(joinedLogs).toContain('MFA_ENABLE_VERIFIED');
    expect(joinedLogs).toContain('mfa-pending-1');
    expect(joinedLogs).not.toContain(validCode);
    expect(joinedLogs).not.toContain(DETERMINISTIC_TEST_SECRET);

    // Re-activating an already enabled enrollment must fail cleanly
    await expect(
      authService.enableMfa(authCtx, validCode, { ipAddress: '127.0.0.1', userAgent: 'jest' }),
    ).rejects.toThrow('MFA is already enabled.');
  });

  it('accepts clock drift within +/-2 steps (+/-60s) including 54s CMOS lag and rejects expired (+90s) or invalid codes', async () => {
    const encrypted = cryptoService.encryptSecret(DETERMINISTIC_TEST_SECRET);
    mfaStore = {
      id: 'mfa-pending-drift',
      userId: authCtx.userId,
      totpSecretEncrypted: encrypted,
      isEnabled: false,
      updatedAt: new Date(FIXED_EPOCH_MS),
    };

    // 1. Invalid code rejected without activating pending MFA
    const wrongCode =
      authenticator.clone({ epoch: FIXED_EPOCH_MS }).generate(DETERMINISTIC_TEST_SECRET) ===
      '000000'
        ? '111111'
        : '000000';
    await expect(
      authService.enableMfa(authCtx, wrongCode, { ipAddress: '127.0.0.1', userAgent: 'jest' }),
    ).rejects.toThrow('Invalid verification code.');
    expect(mfaStore.isEnabled).toBe(false);
    expect(auditLogs.some((a) => a.action === 'AUTH_MFA_ENABLE_FAILED')).toBe(true);

    // 2. Expired code (+90s / +3 steps ahead or behind) is rejected
    const expiredCode = authenticator
      .clone({ epoch: FIXED_EPOCH_MS - 90_000 })
      .generate(DETERMINISTIC_TEST_SECRET);
    await expect(
      authService.enableMfa(authCtx, expiredCode, { ipAddress: '127.0.0.1', userAgent: 'jest' }),
    ).rejects.toThrow('Invalid verification code.');
    expect(mfaStore.isEnabled).toBe(false);

    // 3. Clock drift (+54s client ahead of server -> delta = +2 steps at :25s) succeeds
    const driftedPhoneCode = authenticator
      .clone({ epoch: FIXED_EPOCH_MS + 54_000 })
      .generate(DETERMINISTIC_TEST_SECRET);
    const enabled = await authService.enableMfa(authCtx, driftedPhoneCode, {
      ipAddress: '127.0.0.1',
      userAgent: 'jest',
    });
    expect(enabled.recoveryCodes).toHaveLength(8);
    expect(mfaStore.isEnabled).toBe(true);
    expect(logMessages.join('\n')).toContain('"clockDeltaSteps":2');
    expect(dateNowSpy).toHaveBeenCalled();
  });

  it('allows SUPER_ADMIN login without MFA under local dev OPTIONAL policy when MFA is disabled, while enforcing PARTIAL_MFA when enabled', async () => {
    // 1. Local dev default (NODE_ENV=development) with MFA disabled -> AUTHENTICATED directly
    const devLoginDisabled = await authService.login('dev-admin@icms.local', 'DevOnlyPass#2026!', {
      ipAddress: '127.0.0.1',
      userAgent: 'jest',
    });
    expect(devLoginDisabled.authState).toBe(SessionAuthState.AUTHENTICATED);
    expect(devLoginDisabled.mfaRequiredByRole).toBe(false);

    // 2. When MFA IS enabled on account, even in OPTIONAL mode login MUST require PARTIAL_MFA
    mfaStore = {
      id: 'mfa-active-1',
      userId: authCtx.userId,
      totpSecretEncrypted: cryptoService.encryptSecret(DETERMINISTIC_TEST_SECRET),
      isEnabled: true,
      updatedAt: new Date(FIXED_EPOCH_MS),
    };
    const devLoginEnabled = await authService.login('dev-admin@icms.local', 'DevOnlyPass#2026!', {
      ipAddress: '127.0.0.1',
      userAgent: 'jest',
    });
    expect(devLoginEnabled.authState).toBe(SessionAuthState.PARTIAL_MFA);
    expect(devLoginEnabled.mfaRequiredByRole).toBe(false);

    // 3. Production defaults to optional, while explicit role_based remains available.
    mfaStore = null;
    nodeEnvValue = 'production';
    const prodLogin = await authService.login('dev-admin@icms.local', 'DevOnlyPass#2026!', {
      ipAddress: '127.0.0.1',
      userAgent: 'jest',
    });
    expect(prodLogin.authState).toBe(SessionAuthState.AUTHENTICATED);
    expect(prodLogin.mfaRequiredByRole).toBe(false);
    expect(await mfaPolicyService.isMfaRequiredForUserRoles([RoleCode.HR_ADMIN])).toBe(false);
    expect(await mfaPolicyService.isMfaRequiredForUserRoles([RoleCode.EMPLOYEE])).toBe(false);

    companyMfaSetting = { value: { mode: 'ROLE_BASED', mandatoryRoles: [RoleCode.HR_ADMIN] } };
    expect(await mfaPolicyService.isMfaRequiredForUserRoles([RoleCode.HR_ADMIN])).toBe(true);

    // A validated deployment override takes precedence over the already-seeded company value.
    mfaEnforcementMode = 'optional';
    const overriddenPolicy = await mfaPolicyService.getEffectivePolicy();
    expect(overriddenPolicy.source).toBe('ENVIRONMENT_OVERRIDE');
    expect(await mfaPolicyService.isMfaRequiredForUserRoles([RoleCode.HR_ADMIN])).toBe(false);
  });
});
