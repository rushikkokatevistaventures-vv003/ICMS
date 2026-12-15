import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DEFAULT_ROLE_PERMISSIONS, RoleCode, SessionAuthState, UserStatus } from '@icms/shared';
import cookieParser from 'cookie-parser';
import { authenticator } from 'otplib';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { CryptoService } from './crypto.service';

describe('Auth, Mandatory MFA & RBAC Privacy (HTTP Integration)', () => {
  let app: INestApplication;
  let cryptoService: CryptoService;

  const adminUserId = '00000000-0000-4000-8000-000000000001';
  const adminEmpId = '00000000-0000-4000-8000-000000000002';
  const hrUserId = '11111111-1111-4111-8111-111111111111';
  const hrEmpId = '22222222-2222-4222-8222-222222222222';
  const empUserId = '33333333-3333-4333-8333-333333333333';
  const empId = '44444444-4444-4444-8444-444444444444';
  const otherEmpId = '55555555-5555-4555-8555-555555555555';

  // Stateful in-memory Prisma double for auth/session/MFA/employee tests
  const sessions = new Map<string, Record<string, unknown>>();
  const mfaConfigs = new Map<string, Record<string, unknown>>();
  const users = new Map<string, Record<string, unknown>>();
  const companySettings = new Map<string, Record<string, unknown>>();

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
      create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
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
      delete: jest.fn(async ({ where }: { where: { userId: string } }) => {
        const existed = mfaConfigs.get(where.userId) ?? null;
        mfaConfigs.delete(where.userId);
        return existed;
      }),
    },
    department: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    employee: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        employeeCode: 'EMP-MOCK',
        fullName: 'Mock Employee',
        workEmail: 'mock@icms.local',
        employmentType: 'FULL_TIME',
        employmentStatus: 'ACTIVE',
        joiningDate: new Date('2026-01-01'),
        department: null,
        designation: null,
        reportingManager: null,
        createdAt: new Date('2026-01-01'),
      })),
    },
    employmentContract: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'contract-1',
          employeeId: empId,
          title: 'Full-Time Agreement',
          compensationAmount: '100000.00',
        },
      ]),
    },
  };

  beforeAll(async () => {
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
    const passwordHash = await cryptoService.hashPassword('StrongPassphrase!2026');

    users.set(adminUserId, {
      id: adminUserId,
      email: 'admin@icms.local',
      passwordHash,
      status: UserStatus.ACTIVE,
      failedLoginAttempts: 0,
      lockedUntil: null,
      mustChangePassword: false,
      userRoles: buildUserRoles(RoleCode.SUPER_ADMIN),
      employee: { id: adminEmpId, employeeCode: 'EMP-0000', fullName: 'Super Admin' },
    });

    users.set(hrUserId, {
      id: hrUserId,
      email: 'hr@icms.local',
      passwordHash,
      status: UserStatus.ACTIVE,
      failedLoginAttempts: 0,
      lockedUntil: null,
      mustChangePassword: false,
      userRoles: buildUserRoles(RoleCode.HR_ADMIN),
      employee: { id: hrEmpId, employeeCode: 'EMP-0001', fullName: 'HR User' },
    });

    users.set(empUserId, {
      id: empUserId,
      email: 'member@icms.local',
      passwordHash,
      status: UserStatus.ACTIVE,
      failedLoginAttempts: 0,
      lockedUntil: null,
      mustChangePassword: false,
      userRoles: buildUserRoles(RoleCode.EMPLOYEE),
      employee: { id: empId, employeeCode: 'EMP-0002', fullName: 'Member User' },
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('rejects unauthenticated requests to protected routes with 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/employees').expect(401);
  });

  it('allows SUPER_ADMIN and HR_ADMIN login without mandatory MFA under dev OPTIONAL policy, while supporting optional MFA enable/challenge/disable', async () => {
    const adminAgent = request.agent(app.getHttpServer());

    // Super Admin signs in without MFA when policy is OPTIONAL and MFA is disabled
    const adminLogin = await adminAgent
      .post('/api/v1/auth/login')
      .send({ email: 'admin@icms.local', password: 'StrongPassphrase!2026' })
      .expect(201);
    expect(adminLogin.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);
    expect(adminLogin.body.data.mfaRequiredByRole).toBe(false);
    await adminAgent.get('/api/v1/employees').expect(200);

    // Super Admin voluntarily enables MFA -> subsequent login MUST require PARTIAL_MFA
    const setupRes = await adminAgent.post('/api/v1/auth/mfa/setup').expect(201);
    const adminSecret = setupRes.body.data.manualKey as string;
    const enableRes = await adminAgent
      .post('/api/v1/auth/mfa/enable')
      .send({ code: authenticator.generate(adminSecret) })
      .expect(201);
    expect(enableRes.body.data.recoveryCodes).toHaveLength(8);

    const challengeAgent = request.agent(app.getHttpServer());
    const challengeLogin = await challengeAgent
      .post('/api/v1/auth/login')
      .send({ email: 'admin@icms.local', password: 'StrongPassphrase!2026' })
      .expect(201);
    expect(challengeLogin.body.data.authState).toBe(SessionAuthState.PARTIAL_MFA);
    await challengeAgent.get('/api/v1/employees').expect(403);

    await challengeAgent
      .post('/api/v1/auth/mfa/verify')
      .send({ code: authenticator.generate(adminSecret) })
      .expect(201);
    await challengeAgent.get('/api/v1/employees').expect(200);

    // Because active policy is OPTIONAL, user may disable optional MFA
    await challengeAgent
      .post('/api/v1/auth/mfa/disable')
      .send({
        currentPassword: 'StrongPassphrase!2026',
        code: authenticator.generate(adminSecret),
      })
      .expect(201);
  });

  it('enforces mandatory MFA for SUPER_ADMIN and HR_ADMIN when company policy is set to ROLE_BASED', async () => {
    const adminAgent = request.agent(app.getHttpServer());
    await adminAgent
      .post('/api/v1/auth/login')
      .send({ email: 'admin@icms.local', password: 'StrongPassphrase!2026' })
      .expect(201);

    await adminAgent
      .put('/api/v1/admin/settings/mfa-policy')
      .send({
        mode: 'ROLE_BASED',
        mandatoryRoles: [RoleCode.SUPER_ADMIN, RoleCode.HR_ADMIN],
      })
      .expect(200);

    const hrAgent = request.agent(app.getHttpServer());
    const hrLogin = await hrAgent
      .post('/api/v1/auth/login')
      .send({ email: 'hr@icms.local', password: 'StrongPassphrase!2026' })
      .expect(201);
    expect(hrLogin.body.data.authState).toBe(SessionAuthState.MFA_SETUP_REQUIRED);
    expect(hrLogin.body.data.mfaRequiredByRole).toBe(true);

    const blockedRes = await hrAgent.get('/api/v1/employees').expect(403);
    expect(blockedRes.body.error.code).toBe('MFA_SETUP_REQUIRED');

    const setupRes = await hrAgent.post('/api/v1/auth/mfa/setup').expect(201);
    const hrCode = authenticator.generate(setupRes.body.data.manualKey);
    await hrAgent.post('/api/v1/auth/mfa/enable').send({ code: hrCode }).expect(201);
    await hrAgent.get('/api/v1/employees').expect(200);

    // HR_ADMIN cannot disable mandatory MFA under ROLE_BASED policy
    const disableRes = await hrAgent
      .post('/api/v1/auth/mfa/disable')
      .send({ currentPassword: 'StrongPassphrase!2026', code: hrCode })
      .expect(403);
    expect(disableRes.body.error.code).toBe('MFA_MANDATORY_FOR_ROLE');
  });

  it('enforces RBAC admin blocks and employee private record isolation', async () => {
    const agent = request.agent(app.getHttpServer());

    const loginRes = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'member@icms.local', password: 'StrongPassphrase!2026' })
      .expect(201);
    expect(loginRes.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);

    // Employee cannot access admin user management, employee directory, departments, or reports
    await agent.get('/api/v1/admin/users').expect(403);
    await agent.get('/api/v1/employees').expect(403);
    await agent.get('/api/v1/departments').expect(403);
    await agent.get('/api/v1/designations').expect(403);
    await agent.get('/api/v1/reports/work-summary').expect(403);
    await agent.get('/api/v1/reports/attendance').expect(403);
    await agent.get('/api/v1/reports/leave').expect(403);
    await agent.get('/api/v1/reports/projects-vs-actual').expect(403);
    await agent.get('/api/v1/reports/export/work-summary').expect(403);

    // Employee can view their own profile and contracts, but NOT another employee's
    await agent.get(`/api/v1/employees/${empId}`).expect(200);
    await agent.get(`/api/v1/employees/${empId}/contracts`).expect(200);

    const deniedProfile = await agent.get(`/api/v1/employees/${otherEmpId}`).expect(403);
    expect(deniedProfile.body.error.code).toBe('EMPLOYEE_PRIVACY_DENIED');

    const denied = await agent.get(`/api/v1/employees/${otherEmpId}/contracts`).expect(403);
    expect(denied.body.error.code).toBe('EMPLOYEE_PRIVACY_DENIED');

    // Verify unaffected roles retain access to Employees, Departments, and Reports
    for (const privRole of [
      RoleCode.SUPER_ADMIN,
      RoleCode.HR_ADMIN,
      RoleCode.PROJECT_MANAGER,
      RoleCode.FINANCE,
    ]) {
      expect(DEFAULT_ROLE_PERMISSIONS[privRole]).toEqual(
        expect.arrayContaining(['employees:read_directory', 'org:read', 'reports:read_work']),
      );
    }
  });
});
