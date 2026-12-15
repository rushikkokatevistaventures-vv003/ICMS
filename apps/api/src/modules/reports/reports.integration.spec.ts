import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ProjectStatus, SessionAuthState } from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { resolveIntegrationDbUrl } from '../../../test/test-db.util';
import { AppModule } from '../../app.module';

describe('Phase 6: Dashboards, Reports & CSV Exports (Live Postgres HTTP Integration)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  let adminCookie = '';
  let hrCookie = '';
  let empCookie = '';
  let adminEmpId = '';
  let empId = '';
  let projectId = '';
  const createdSessionIds: string[] = [];

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const testDbUrl = resolveIntegrationDbUrl();
    process.env.DATABASE_URL = testDbUrl;
    process.env.DIRECT_URL = testDbUrl;

    prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
    await prisma.$connect();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    const [adminEmp, hrEmp, emp] = await Promise.all([
      prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'DEV-EMP-001' } }),
      prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'DEV-EMP-002' } }),
      prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'DEV-EMP-003' } }),
    ]);
    adminEmpId = adminEmp.id;
    empId = emp.id;

    const createTestSession = async (userId: string) => {
      const raw = randomBytes(24).toString('hex');
      const tokenHash = createHash('sha256').update(raw).digest('hex');
      const sess = await prisma.session.create({
        data: {
          userId,
          tokenHash,
          authState: SessionAuthState.AUTHENTICATED,
          expiresAt: new Date(Date.now() + 3600_000),
          lastActiveAt: new Date(),
        },
      });
      createdSessionIds.push(sess.id);
      return `icms_sid=${raw}`;
    };

    adminCookie = await createTestSession(adminEmp.userId!);
    hrCookie = await createTestSession(hrEmp.userId!);
    empCookie = await createTestSession(emp.userId!);

    const proj = await prisma.project.create({
      data: {
        projectCode: `P6-REP-${Date.now()}`,
        name: 'Reporting Test Project',
        projectManagerId: adminEmpId,
        status: ProjectStatus.ACTIVE,
        estimatedHours: 40,
        workLogs: {
          create: {
            employeeId: empId,
            workDate: new Date('2026-12-14'),
            activityType: 'DEVELOPMENT',
            description: 'Report test hours',
            entryMode: 'MANUAL',
            status: 'COMPLETED',
            totalSeconds: 7200,
            isBillable: true,
          },
        },
      },
    });
    projectId = proj.id;
  });

  afterAll(async () => {
    await prisma.workLog.deleteMany({ where: { projectId } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    if (createdSessionIds.length > 0) {
      await prisma.session.deleteMany({ where: { id: { in: createdSessionIds } } });
    }
    await prisma.$disconnect();
    if (app) await app.close();
  });

  it('returns role-adaptive dashboard widgets per role', async () => {
    const empDash = await request(app.getHttpServer())
      .get('/api/v1/dashboards/summary')
      .set('Cookie', [empCookie])
      .expect(200);
    expect(empDash.body.data.employee).toBeDefined();
    expect(empDash.body.data.hrAdmin).toBeUndefined();
    expect(empDash.body.data.superAdmin).toBeUndefined();

    const hrDash = await request(app.getHttpServer())
      .get('/api/v1/dashboards/summary')
      .set('Cookie', [hrCookie])
      .expect(200);
    expect(hrDash.body.data.hrAdmin).toBeDefined();
    expect(hrDash.body.data.hrAdmin.totalEmployees).toBeGreaterThanOrEqual(4);
    expect(hrDash.body.data.superAdmin).toBeUndefined();

    const adminDash = await request(app.getHttpServer())
      .get('/api/v1/dashboards/summary')
      .set('Cookie', [adminCookie])
      .expect(200);
    expect(adminDash.body.data.superAdmin).toBeDefined();
    expect(adminDash.body.data.projectManager).toBeDefined();
    expect(adminDash.body.data.superAdmin.systemHealth.database).toBe('up');
  });

  it('enforces RBAC scopes on operational reports and exports CSV safely', async () => {
    // Employee cannot view attendance/leave org reports or other employees' work summary
    await request(app.getHttpServer())
      .get('/api/v1/reports/attendance')
      .set('Cookie', [empCookie])
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/reports/leave')
      .set('Cookie', [empCookie])
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/reports/work-summary?employeeId=${adminEmpId}`)
      .set('Cookie', [empCookie])
      .expect(403);

    // HR can view work summary, attendance, leave, and export CSV
    const workSummary = await request(app.getHttpServer())
      .get('/api/v1/reports/work-summary?from=2026-12-01&to=2026-12-31')
      .set('Cookie', [hrCookie])
      .expect(200);
    expect(workSummary.body.data.totalSeconds).toBeGreaterThanOrEqual(7200);

    const projectsReport = await request(app.getHttpServer())
      .get('/api/v1/reports/projects-vs-actual')
      .set('Cookie', [adminCookie])
      .expect(200);
    const prjRow = projectsReport.body.data.projects.find(
      (p: { projectId: string }) => p.projectId === projectId,
    );
    expect(prjRow.estimatedHours).toBe(40);
    expect(prjRow.actualHours).toBe(2);

    const csvRes = await request(app.getHttpServer())
      .get('/api/v1/reports/export/work-summary?from=2026-12-01&to=2026-12-31')
      .set('Cookie', [hrCookie])
      .expect(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('Employee Code,Employee Name');
  });
});
