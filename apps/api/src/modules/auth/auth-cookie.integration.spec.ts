import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DEFAULT_ROLE_PERMISSIONS, RoleCode, SessionAuthState, UserStatus } from '@icms/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { CryptoService } from './crypto.service';

describe('Auth Session Cookie Forwarding & Logout (HTTP Integration)', () => {
  let app: INestApplication;

  const empUserId = '33333333-3333-4333-8333-333333333333';
  const empId = '44444444-4444-4444-8444-444444444444';

  const sessions = new Map<string, Record<string, unknown>>();
  const users = new Map<string, Record<string, unknown>>();
  const companySettings = new Map<string, Record<string, unknown>>();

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
        return { ...user, mfaConfiguration: null };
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
          user: { ...user, mfaConfiguration: null },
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

    const cryptoService = moduleRef.get(CryptoService);
    const passwordHash = await cryptoService.hashPassword('StrongPassphrase!2026');

    users.set(empUserId, {
      id: empUserId,
      email: 'member@icms.local',
      passwordHash,
      status: UserStatus.ACTIVE,
      failedLoginAttempts: 0,
      lockedUntil: null,
      mustChangePassword: false,
      userRoles: [
        {
          role: {
            id: `role-${RoleCode.EMPLOYEE}`,
            code: RoleCode.EMPLOYEE,
            name: RoleCode.EMPLOYEE,
            rolePermissions: DEFAULT_ROLE_PERMISSIONS[RoleCode.EMPLOYEE].map((key) => ({
              permission: { key },
            })),
          },
        },
      ],
      employee: { id: empId, employeeCode: 'EMP-0002', fullName: 'Member User' },
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('forwards session cookie across login, simulated page refresh (/auth/me), and clears it on logout', async () => {
    const httpServer = app.getHttpServer();

    const loginRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .send({ email: 'member@icms.local', password: 'StrongPassphrase!2026' })
      .expect(201);

    expect(loginRes.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);

    const rawSetCookieHeader = loginRes.headers['set-cookie'];
    const setCookies = Array.isArray(rawSetCookieHeader)
      ? rawSetCookieHeader
      : [String(rawSetCookieHeader ?? '')];
    const sidCookie = setCookies.find((entry) => entry.startsWith('icms_sid='));
    expect(sidCookie).toBeDefined();
    expect(sidCookie).toContain('HttpOnly');
    expect(sidCookie).toContain('Path=/');
    expect(sidCookie).toContain('SameSite=Lax');
    expect(sidCookie).not.toMatch(/Domain=/i);

    const forwardedCookieHeader = sidCookie!.split(';')[0];

    // Simulated page refresh forwarding the same-origin Cookie header to /auth/me
    const refreshMeRes = await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Cookie', forwardedCookieHeader)
      .expect(200);
    expect(refreshMeRes.body.data.email).toBe('member@icms.local');
    expect(refreshMeRes.body.data.authState).toBe(SessionAuthState.AUTHENTICATED);

    // Logout sends matching cookie clearing directives and revokes session
    const logoutRes = await request(httpServer)
      .post('/api/v1/auth/logout')
      .set('Cookie', forwardedCookieHeader)
      .expect(201);
    expect(logoutRes.body.data.loggedOut).toBe(true);

    const clearSetCookieHeader = logoutRes.headers['set-cookie'];
    const clearCookies = Array.isArray(clearSetCookieHeader)
      ? clearSetCookieHeader
      : [String(clearSetCookieHeader ?? '')];
    const clearedSidCookie = clearCookies.find((entry) => entry.startsWith('icms_sid='));
    expect(clearedSidCookie).toBeDefined();
    expect(clearedSidCookie).toContain('HttpOnly');
    expect(clearedSidCookie).toContain('Path=/');
    expect(clearedSidCookie).toContain('SameSite=Lax');

    const postLogoutRes = await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Cookie', forwardedCookieHeader)
      .expect(401);
    expect(postLogoutRes.body.error.code).toBe('SESSION_INVALID');

    const missingCookieRes = await request(httpServer).get('/api/v1/auth/me').expect(401);
    expect(missingCookieRes.body.error.code).toBe('SESSION_MISSING');
  });
});
