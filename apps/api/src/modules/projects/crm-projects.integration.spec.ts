import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ClientStatus,
  DEFAULT_ROLE_PERMISSIONS,
  LeadStage,
  ProjectStatus,
  RoleCode,
  SessionAuthState,
  UserStatus,
} from '@icms/shared';
import cookieParser from 'cookie-parser';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';

describe('CRM & Projects RBAC Integration', () => {
  let app: INestApplication;

  const pmToken = 'pm-raw-session-token';
  const empToken = 'emp-raw-session-token';
  const pmEmpId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherPmEmpId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const memberEmpId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const leadId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const pmProjectId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const otherProjectId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

  let leadRecord: Record<string, unknown>;
  let clientCounter = 0;

  const buildSession = (token: string, roleCode: RoleCode, employeeId: string, userId: string) => ({
    id: `sess-${roleCode}`,
    userId,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    authState: SessionAuthState.AUTHENTICATED,
    revokedAt: null,
    expiresAt: new Date(Date.now() + 3600_000),
    lastActiveAt: new Date(),
    user: {
      id: userId,
      email: `${roleCode.toLowerCase()}@icms.local`,
      status: UserStatus.ACTIVE,
      mustChangePassword: false,
      mfaConfiguration: { isEnabled: false },
      employee: { id: employeeId, employeeCode: `EMP-${roleCode}`, fullName: roleCode },
      userRoles: [
        {
          role: {
            code: roleCode,
            rolePermissions: DEFAULT_ROLE_PERMISSIONS[roleCode].map((key) => ({
              permission: { key },
            })),
          },
        },
      ],
    },
  });

  const projectsMap = new Map<string, Record<string, unknown>>();

  const mockPrisma: Record<string, unknown> = {
    $connect: jest.fn(),
    $disconnect: jest.fn(),
    ping: jest.fn().mockResolvedValue(true),
    $transaction: jest.fn(async (arg: unknown): Promise<unknown> => {
      if (Array.isArray(arg)) return Promise.all(arg);
      if (typeof arg === 'function') {
        return (arg as (tx: Record<string, unknown>) => Promise<unknown>)(mockPrisma);
      }
      return arg;
    }),
    auditLog: { create: jest.fn().mockResolvedValue({ id: 'a1' }) },
    session: {
      findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
        if (where.tokenHash === createHash('sha256').update(pmToken).digest('hex')) {
          return buildSession(pmToken, RoleCode.PROJECT_MANAGER, pmEmpId, 'u-pm');
        }
        if (where.tokenHash === createHash('sha256').update(empToken).digest('hex')) {
          return buildSession(empToken, RoleCode.EMPLOYEE, memberEmpId, 'u-emp');
        }
        return null;
      }),
      update: jest.fn(),
    },
    lead: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === leadId ? leadRecord : null,
      ),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(leadRecord, data);
        return leadRecord;
      }),
    },
    client: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        clientCounter += 1;
        return { id: `client-${clientCounter}`, status: ClientStatus.ACTIVE, ...data };
      }),
    },
    clientContact: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'contact-1',
        ...data,
      })),
    },
    project: {
      findUnique: jest.fn(
        async ({ where }: { where: { id: string } }) => projectsMap.get(where.id) ?? null,
      ),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const p = projectsMap.get(where.id)!;
          Object.assign(p, data);
          return p;
        },
      ),
    },
    workLog: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { totalSeconds: 7200 } }),
    },
  };

  beforeAll(async () => {
    leadRecord = {
      id: leadId,
      title: 'Web Platform',
      companyName: 'Beta Tech',
      contactName: 'Contact Person',
      contactEmail: 'contact@beta.test',
      contactPhone: null,
      stage: LeadStage.NEGOTIATION,
      ownerId: pmEmpId,
      convertedClientId: null,
      requirementsSummary: 'Scope v1',
    };

    projectsMap.set(pmProjectId, {
      id: pmProjectId,
      projectCode: 'PRJ-0001',
      name: 'PM Owned Project',
      projectManagerId: pmEmpId,
      status: ProjectStatus.ACTIVE,
      members: [{ employeeId: pmEmpId }, { employeeId: memberEmpId }],
      milestones: [],
      deliverables: [],
      documents: [],
    });

    projectsMap.set(otherProjectId, {
      id: otherProjectId,
      projectCode: 'PRJ-0002',
      name: 'Other PM Project',
      projectManagerId: otherPmEmpId,
      status: ProjectStatus.ACTIVE,
      members: [{ employeeId: otherPmEmpId }],
      milestones: [],
      deliverables: [],
      documents: [],
    });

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
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('blocks standard EMPLOYEE from accessing CRM endpoints', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/crm/leads')
      .set('Cookie', [`icms_sid=${empToken}`])
      .expect(403);
  });

  it('converts a lead to a client transactionally and rejects duplicate conversion', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/crm/leads/${leadId}/convert`)
      .set('Cookie', [`icms_sid=${pmToken}`])
      .send({ clientCode: 'CLI-0001', industry: 'Software' })
      .expect(201);

    expect(res.body.data.clientCode).toBe('CLI-0001');
    expect(leadRecord.stage).toBe(LeadStage.WON);

    const dup = await request(app.getHttpServer())
      .post(`/api/v1/crm/leads/${leadId}/convert`)
      .set('Cookie', [`icms_sid=${pmToken}`])
      .send({ clientCode: 'CLI-0002' })
      .expect(409);

    expect(dup.body.error.code).toBe('LEAD_ALREADY_CONVERTED');
  });

  it('enforces ProjectAccessPolicy for employee read and PM manage scopes', async () => {
    // Employee can view assigned project with aggregated actualHours
    const okProj = await request(app.getHttpServer())
      .get(`/api/v1/projects/${pmProjectId}`)
      .set('Cookie', [`icms_sid=${empToken}`])
      .expect(200);
    expect(okProj.body.data.actualHours).toBe(2);

    // Employee CANNOT view unassigned project
    const deniedProj = await request(app.getHttpServer())
      .get(`/api/v1/projects/${otherProjectId}`)
      .set('Cookie', [`icms_sid=${empToken}`])
      .expect(403);
    expect(deniedProj.body.error.code).toBe('PROJECT_ACCESS_DENIED');

    // PM CANNOT mutate another PM's project
    const deniedMutate = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${otherProjectId}`)
      .set('Cookie', [`icms_sid=${pmToken}`])
      .send({ status: ProjectStatus.ON_HOLD })
      .expect(403);
    expect(deniedMutate.body.error.code).toBe('PROJECT_MANAGE_DENIED');

    // PM CAN update own project
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${pmProjectId}`)
      .set('Cookie', [`icms_sid=${pmToken}`])
      .send({ status: ProjectStatus.COMPLETED })
      .expect(200);
  });
});
