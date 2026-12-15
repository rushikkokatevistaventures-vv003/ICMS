import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { DEFAULT_ROLE_PERMISSIONS, RoleCode, SessionAuthState, UserStatus } from '@icms/shared';
import cookieParser from 'cookie-parser';
import { authenticator } from 'otplib';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { CryptoService } from './crypto.service';

describe('MFA Verification, Recovery Codes & Re-enrollment (HTTP Integration)', () => {
  let app: INestApplication;
  let cryptoService: CryptoService;

  const adminUserId = 'aaaa1111-1111-4111-8111-111111111111';
  const adminEmpId = 'aaaa2222-2222-4222-8222-222222222222';
  const targetUserId = 'bbbb1111-1111-4111-8111-111111111111';
  const targetEmpId = 'bbbb2222-2222-4222-8222-222222222222';

  const sessions = new Map<string, Record<string, unknown>>();
  const mfaConfigs = new Map<string, Record<string, unknown>>();
  const users = new Map<string, Record<string, unknown>>();
  const companySettings = new Map<string, Record<string, unknown>>();
  const auditLogs: Array<Record<string, unknown>> = [];

  const buildUserRoles = (roleCode: RoleCode) => [
    {
      role: {
        id: `role-${roleCode}`,
        code: roleCode,
        name: roleCode,
        rolePermissions: DEFAULT_ROLE_PERMISSIONS[roleCode].map((key) => ({
          permission: { key },
        })),
      },
    },
  ];

  const mockPrisma: Record<string, unknown> = {
    $connect: jest.fn(),
    $disconnect: jest.fn(),
    ping: jest.fn().mockResolvedValue(true),
    $transaction: jest.fn(async (arg: unknown): Promise<unknown> => {
      if (Array.isArray(arg)) {
        return Promise.all(arg);
      }
      if (typeof arg === 'function') {
        return (arg as (tx: Record<string, unknown>) => Promise<unknown>)(mockPrisma);
      }
      return arg;
    }),
    companySetting: {
      findUnique: jest.fn(async ({ where }: { where: { key: string } }) => {
        return companySettings.get(where.key) ?? null;
      }),
      upsert: jest.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { key: string };
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          const existing = companySettings.get(where.key);
          const next = existing
            ? { ...existing, ...update }
            : { id: `set-${where.key}`, ...create };
          companySettings.set(where.key, next);
          return next;
        },
      ),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const entry = { id: `audit-${auditLogs.length + 1}`, ...data };
        auditLogs.push(entry);
        return entry;
      }),
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { email?: string; id?: string } }) => {
        const user = where.email
          ? Array.from(users.values()).find((u) => u.email === where.email)
          : users.get(where.id!);
        if (!user) return null;
        return {
          ...user,
          mfaConfiguration: mfaConfigs.get(user.id as string) ?? null,
        };
      }),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const u = users.get(where.id);
          if (!u) return null;
          Object.assign(u, data);
          return u;
        },
      ),
    },
    session: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const id = `sess-${sessions.size + 1}`;
        const record = { id, revokedAt: null, ...data };
        sessions.set(data.tokenHash as string, record);
        return record;
      }),
      findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
        const sess = sessions.get(where.tokenHash);
        if (!sess) return null;
        const user = users.get(sess.userId as string)!;
        return {
          ...sess,
          user: {
            ...user,
            mfaConfiguration: mfaConfigs.get(user.id as string) ?? null,
          },
        };
      }),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          for (const sess of sessions.values()) {
            if (sess.id === where.id) {
              Object.assign(sess, data);
              return sess;
            }
          }
          return null;
        },
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { userId?: string; revokedAt?: null };
          data: Record<string, unknown>;
        }) => {
          let count = 0;
          for (const sess of sessions.values()) {
            const matchesUser = !where.userId || sess.userId === where.userId;
            const matchesRevoked =
              where.revokedAt === undefined || sess.revokedAt === where.revokedAt;
            if (matchesUser && matchesRevoked) {
              Object.assign(sess, data);
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
    mfaConfiguration: {
      findUnique: jest.fn(async ({ where }: { where: { userId: string } }) => {
        return mfaConfigs.get(where.userId) ?? null;
      }),
      upsert: jest.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { userId: string };
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          const existing = mfaConfigs.get(where.userId);
          const next = existing
            ? { ...existing, ...update }
            : { id: `mfa-${where.userId}`, ...create };
          mfaConfigs.set(where.userId, next);
          return next;
        },
      ),
      update: jest.fn(
        async ({ where, data }: { where: { userId: string }; data: Record<string, unknown> }) => {
          const existing = mfaConfigs.get(where.userId)!;
          Object.assign(existing, data);
          return existing;
        },
      ),
      deleteMany: jest.fn(async ({ where }: { where: { userId: string } }) => {
        const existed = mfaConfigs.delete(where.userId);
        return { count: existed ? 1 : 0 };
      }),
    },
    employee: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
  };

  let targetTotpSecret = '';
  let targetRecoveryCodes: string[] = [];
  const password = 'StrongPassphrase!2026';

  let throttlerSpy: jest.SpyInstance;

  beforeAll(async () => {
    throttlerSpy = jest.spyOn(ThrottlerGuard.prototype, 'canActivate').mockResolvedValue(true);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    cryptoService = moduleRef.get(CryptoService);
    const passwordHash = await cryptoService.hashPassword(password);

    users.set(adminUserId, {
      id: adminUserId,
      email: 'super-admin@icms.local',
      passwordHash,
      status: UserStatus.ACTIVE,
      failedLoginAttempts: 0,
      lockedUntil: null,
      mustChangePassword: false,
      userRoles: buildUserRoles(RoleCode.SUPER_ADMIN),
      employee: { id: adminEmpId, employeeCode: 'EMP-0001', fullName: 'Super Admin' },
    });

    users.set(targetUserId, {
      id: targetUserId,
      email: 'hr-target@icms.local',
      passwordHash,
      status: UserStatus.ACTIVE,
      failedLoginAttempts: 0,
      lockedUntil: null,
      mustChangePassword: false,
      userRoles: buildUserRoles(RoleCode.HR_ADMIN),
      employee: { id: targetEmpId, employeeCode: 'EMP-0002', fullName: 'Target HR' },
    });

    // Enroll target HR account initially via /auth/mfa/setup -> /auth/mfa/enable
    const enrollAgent = request.agent(app.getHttpServer());
    await enrollAgent
      .post('/api/v1/auth/login')
      .send({ email: 'hr-target@icms.local', password })
      .expect(201);
    const setupRes = await enrollAgent.post('/api/v1/auth/mfa/setup').expect(201);
    targetTotpSecret = setupRes.body.data.manualKey as string;
    const enableRes = await enrollAgent
      .post('/api/v1/auth/mfa/enable')
      .send({ code: authenticator.generate(targetTotpSecret) })
      .expect(201);
    targetRecoveryCodes = enableRes.body.data.recoveryCodes as string[];
  });

  afterAll(async () => {
    throttlerSpy?.mockRestore();
    if (app) {
      await app.close();
    }
  });

  it('rejects invalid TOTP codes without authenticating session or consuming recovery codes', async () => {
    const agent = request.agent(app.getHttpServer());
    const loginRes = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'hr-target@icms.local', password })
      .expect(201);
    expect(loginRes.body.data.authState).toBe(SessionAuthState.PARTIAL_MFA);

    const wrongCode = authenticator.generate(targetTotpSecret) === '000000' ? '111111' : '000000';
    const failRes = await agent
      .post('/api/v1/auth/mfa/verify')
      .send({ code: wrongCode })
      .expect(401);
    expect(failRes.body.error.code).toBe('INVALID_MFA_CODE');
    expect(failRes.body.error.message).toBe('Invalid MFA or recovery code.');

    // Session remains in PARTIAL_MFA and blocked from protected routes
    await agent.get('/api/v1/employees').expect(403);
    const storedConfig = mfaConfigs.get(targetUserId) as {
      recoveryCodesHash: Array<{ usedAt: string | null }>;
    };
    expect(storedConfig.recoveryCodesHash.every((rc) => rc.usedAt === null)).toBe(true);
  });

  it('rejects expired TOTP codes outside the permitted clock-drift window', async () => {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/v1/auth/login')
      .send({ email: 'hr-target@icms.local', password })
      .expect(201);

    const expiredToken = authenticator
      .clone({ epoch: Date.now() - 120_000 })
      .generate(targetTotpSecret);
    const failRes = await agent
      .post('/api/v1/auth/mfa/verify')
      .send({ code: expiredToken })
      .expect(401);
    expect(failRes.body.error.code).toBe('INVALID_MFA_CODE');

    const meRes = await agent.get('/api/v1/auth/me').expect(200);
    expect(meRes.body.data.authState).toBe(SessionAuthState.PARTIAL_MFA);
  });

  it('accepts valid TOTP codes (even with spaces) and upgrades session to AUTHENTICATED', async () => {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/v1/auth/login')
      .send({ email: 'hr-target@icms.local', password })
      .expect(201);

    const token = authenticator.generate(targetTotpSecret);
    const spacedToken = `${token.slice(0, 3)} ${token.slice(3)}`;

    const verifyRes = await agent
      .post('/api/v1/auth/mfa/verify')
      .send({ code: spacedToken })
      .expect(201);
    expect(verifyRes.body.data.verified).toBe(true);
    expect(verifyRes.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);

    const meRes = await agent.get('/api/v1/auth/me').expect(200);
    expect(meRes.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);
    await agent.get('/api/v1/employees').expect(200);
  });

  it('accepts a valid recovery code once and enforces single-use rejection on replay', async () => {
    const recovery = targetRecoveryCodes[0]!;
    const compactRecovery = recovery.replace('-', '').toLowerCase();

    const firstAgent = request.agent(app.getHttpServer());
    await firstAgent
      .post('/api/v1/auth/login')
      .send({ email: 'hr-target@icms.local', password })
      .expect(201);

    const okRes = await firstAgent
      .post('/api/v1/auth/mfa/verify')
      .send({ recoveryCode: compactRecovery })
      .expect(201);
    expect(okRes.body.data.verified).toBe(true);
    expect(okRes.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);
    await firstAgent.get('/api/v1/employees').expect(200);

    // Attempt to replay the same recovery code on a fresh session must fail
    const secondAgent = request.agent(app.getHttpServer());
    await secondAgent
      .post('/api/v1/auth/login')
      .send({ email: 'hr-target@icms.local', password })
      .expect(201);

    const replayRes = await secondAgent
      .post('/api/v1/auth/mfa/verify')
      .send({ recoveryCode: recovery })
      .expect(401);
    expect(replayRes.body.error.code).toBe('INVALID_MFA_CODE');
  });

  it('allows SUPER_ADMIN direct login under dev OPTIONAL policy and enforces MFA when company policy switches to ROLE_BASED', async () => {
    // 1. Under dev OPTIONAL policy, Super Admin (no MFA enabled) signs in directly as AUTHENTICATED
    const adminAgent = request.agent(app.getHttpServer());
    const adminLogin = await adminAgent
      .post('/api/v1/auth/login')
      .send({ email: 'super-admin@icms.local', password })
      .expect(201);
    expect(adminLogin.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);
    expect(adminLogin.body.data.mfaRequiredByRole).toBe(false);

    // 2. Non-admin (HR_ADMIN lacks USERS_MANAGE and SETTINGS_MANAGE) cannot reset MFA or update policy
    const hrAgent = request.agent(app.getHttpServer());
    await hrAgent
      .post('/api/v1/auth/login')
      .send({ email: 'hr-target@icms.local', password })
      .expect(201);
    await hrAgent
      .post('/api/v1/auth/mfa/verify')
      .send({ code: authenticator.generate(targetTotpSecret) })
      .expect(201);
    await hrAgent.post(`/api/v1/admin/users/${targetUserId}/mfa/reset`).expect(403);
    await hrAgent
      .put('/api/v1/admin/settings/mfa-policy')
      .send({ mode: 'ROLE_BASED', mandatoryRoles: [RoleCode.SUPER_ADMIN, RoleCode.HR_ADMIN] })
      .expect(403);

    // 3. Authenticated Super Admin resets HR user's optional MFA under OPTIONAL policy -> direct login works
    const hrResetRes = await adminAgent
      .post(`/api/v1/admin/users/${targetUserId}/mfa/reset`)
      .expect(201);
    expect(hrResetRes.body.data.reset).toBe(true);
    expect(hrResetRes.body.data.mfaSetupRequiredOnNextLogin).toBe(false);
    expect(
      auditLogs.some((a) => a.action === 'USER_MFA_RESET' && a.entityId === targetUserId),
    ).toBe(true);

    // Old HR session was revoked; next login skips mandatory MFA
    await hrAgent.get('/api/v1/auth/me').expect(401);
    const hrReloginAgent = request.agent(app.getHttpServer());
    const hrReloginRes = await hrReloginAgent
      .post('/api/v1/auth/login')
      .send({ email: 'hr-target@icms.local', password })
      .expect(201);
    expect(hrReloginRes.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);
    expect(hrReloginRes.body.data.mfaRequiredByRole).toBe(false);

    // 4. Configure company policy to production-style ROLE_BASED (SUPER_ADMIN + HR_ADMIN)
    const policyRes = await adminAgent
      .put('/api/v1/admin/settings/mfa-policy')
      .send({
        mode: 'ROLE_BASED',
        mandatoryRoles: [RoleCode.SUPER_ADMIN, RoleCode.HR_ADMIN],
      })
      .expect(200);
    expect(policyRes.body.data.mode).toBe('ROLE_BASED');
    expect(policyRes.body.data.source).toBe('COMPANY_SETTING');

    // Resetting Super Admin now reports mfaSetupRequiredOnNextLogin = true
    const superResetRes = await adminAgent
      .post(`/api/v1/admin/users/${adminUserId}/mfa/reset`)
      .expect(201);
    expect(superResetRes.body.data.reset).toBe(true);
    expect(superResetRes.body.data.mfaSetupRequiredOnNextLogin).toBe(true);

    const reEnrollAgent = request.agent(app.getHttpServer());
    const reloginRes = await reEnrollAgent
      .post('/api/v1/auth/login')
      .send({ email: 'super-admin@icms.local', password })
      .expect(201);
    expect(reloginRes.body.data.authState).toBe(SessionAuthState.MFA_SETUP_REQUIRED);

    const newSetupRes = await reEnrollAgent.post('/api/v1/auth/mfa/setup').expect(201);
    const newSecret = newSetupRes.body.data.manualKey as string;

    const reEnableRes = await reEnrollAgent
      .post('/api/v1/auth/mfa/enable')
      .send({ code: authenticator.generate(newSecret) })
      .expect(201);
    expect(reEnableRes.body.data.recoveryCodes).toHaveLength(8);

    // Session is now AUTHENTICATED and can access protected endpoints
    const meAfter = await reEnrollAgent.get('/api/v1/auth/me').expect(200);
    expect(meAfter.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);
    await reEnrollAgent.get('/api/v1/employees').expect(200);

    // Next login enforces PARTIAL_MFA with new secret
    const verifyNewAgent = request.agent(app.getHttpServer());
    const challengeRes = await verifyNewAgent
      .post('/api/v1/auth/login')
      .send({ email: 'super-admin@icms.local', password })
      .expect(201);
    expect(challengeRes.body.data.authState).toBe(SessionAuthState.PARTIAL_MFA);
    await verifyNewAgent
      .post('/api/v1/auth/mfa/verify')
      .send({ code: authenticator.generate(newSecret) })
      .expect(201);
  });
});
