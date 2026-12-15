import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { BillingModel, ProjectStatus, RoleCode, TaskPriority } from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { resolveIntegrationDbUrl } from '../test/test-db.util';
import { AppModule } from './app.module';

describe('Phase 8 End-to-End Critical Business Journey (Live Postgres HTTP)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  const password = 'E2eStrongPassword!2026';
  let pmUserId = '';
  let devUserId = '';
  let finUserId = '';
  let pmEmpId = '';
  let devEmpId = '';
  let clientId = '';
  let projectId = '';
  let taskId = '';
  let invoiceId = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const testDbUrl = resolveIntegrationDbUrl();
    process.env.DATABASE_URL = testDbUrl;
    process.env.DIRECT_URL = testDbUrl;

    prisma = new PrismaClient({
      datasources: { db: { url: process.env.DATABASE_URL } },
    });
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

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const passHash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    const [dept, desig, pmRole, empRole, finRole] = await Promise.all([
      prisma.department.findFirstOrThrow(),
      prisma.designation.findFirstOrThrow(),
      prisma.role.findUniqueOrThrow({ where: { code: RoleCode.PROJECT_MANAGER } }),
      prisma.role.findUniqueOrThrow({ where: { code: RoleCode.EMPLOYEE } }),
      prisma.role.findUniqueOrThrow({ where: { code: RoleCode.FINANCE } }),
    ]);

    const pmUser = await prisma.user.create({
      data: {
        email: `e2e-pm-${suffix}@test.local`,
        passwordHash: passHash,
        mustChangePassword: false,
        userRoles: { create: [{ roleId: pmRole.id }, { roleId: empRole.id }] },
      },
    });
    pmUserId = pmUser.id;

    const devUser = await prisma.user.create({
      data: {
        email: `e2e-dev-${suffix}@test.local`,
        passwordHash: passHash,
        mustChangePassword: false,
        userRoles: { create: [{ roleId: empRole.id }] },
      },
    });
    devUserId = devUser.id;

    const finUser = await prisma.user.create({
      data: {
        email: `e2e-fin-${suffix}@test.local`,
        passwordHash: passHash,
        mustChangePassword: false,
        userRoles: { create: [{ roleId: finRole.id }] },
      },
    });
    finUserId = finUser.id;

    const pmEmp = await prisma.employee.create({
      data: {
        userId: pmUserId,
        employeeCode: `E2E-PM-${suffix}`,
        fullName: 'E2E Project Manager',
        workEmail: `e2e-pm-${suffix}@test.local`,
        departmentId: dept.id,
        designationId: desig.id,
        employmentType: 'FULL_TIME',
        joiningDate: new Date('2026-01-01'),
      },
    });
    pmEmpId = pmEmp.id;

    const devEmp = await prisma.employee.create({
      data: {
        userId: devUserId,
        employeeCode: `E2E-DEV-${suffix}`,
        fullName: 'E2E Developer',
        workEmail: `e2e-dev-${suffix}@test.local`,
        departmentId: dept.id,
        designationId: desig.id,
        employmentType: 'FULL_TIME',
        reportingManagerId: pmEmpId,
        joiningDate: new Date('2026-01-01'),
      },
    });
    devEmpId = devEmp.id;

    const finEmp = await prisma.employee.create({
      data: {
        userId: finUserId,
        employeeCode: `E2E-FIN-${suffix}`,
        fullName: 'E2E Finance Officer',
        workEmail: `e2e-fin-${suffix}@test.local`,
        departmentId: dept.id,
        designationId: desig.id,
        employmentType: 'FULL_TIME',
        joiningDate: new Date('2026-01-01'),
      },
    });

    const client = await prisma.client.create({
      data: {
        clientCode: `E2E-CLI-${suffix}`,
        name: 'E2E Verified Systems',
        accountOwnerId: pmEmpId,
      },
    });
    clientId = client.id;

    const project = await prisma.project.create({
      data: {
        projectCode: `E2E-PRJ-${suffix}`,
        name: 'E2E Production Readiness Project',
        clientId,
        projectManagerId: pmEmpId,
        status: ProjectStatus.ACTIVE,
        members: {
          create: [
            { employeeId: pmEmpId, projectRole: 'PM', assignedAt: new Date('2026-12-01') },
            { employeeId: devEmpId, projectRole: 'ENGINEER', assignedAt: new Date('2026-12-01') },
          ],
        },
      },
    });
    projectId = project.id;

    void finEmp;
  });

  afterAll(async () => {
    if (invoiceId) {
      await prisma.payment.deleteMany({ where: { invoiceId } });
      await prisma.invoice.deleteMany({ where: { id: invoiceId } });
    }
    if (projectId) {
      await prisma.billingConfiguration.deleteMany({ where: { projectId } });
      await prisma.projectBudget.deleteMany({ where: { projectId } });
      await prisma.task.deleteMany({ where: { projectId } });
    }
    if (devEmpId) {
      await prisma.approval.deleteMany({
        where: { timesheetSubmission: { employeeId: devEmpId } },
      });
      await prisma.timeSession.deleteMany({ where: { employeeId: devEmpId } });
      await prisma.workLog.deleteMany({ where: { employeeId: devEmpId } });
      await prisma.timesheetSubmission.deleteMany({ where: { employeeId: devEmpId } });
      await prisma.attendanceRecord.deleteMany({ where: { employeeId: devEmpId } });
    }
    const userIds = [pmUserId, devUserId, finUserId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.notification.deleteMany({ where: { recipientUserId: { in: userIds } } });
      await prisma.auditLog.deleteMany({ where: { actorUserId: { in: userIds } } });
      await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    }
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    if (clientId) await prisma.client.deleteMany({ where: { id: clientId } });
    if (devEmpId) await prisma.employee.deleteMany({ where: { id: devEmpId } });
    if (pmEmpId) await prisma.employee.deleteMany({ where: { id: pmEmpId } });
    await prisma.employee.deleteMany({ where: { userId: { in: userIds } } });
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
    if (app) await app.close();
  });

  it('executes full E2E flow: login, health probes, attendance, task timer, weekly approval lock, and finance billing isolation', async () => {
    // 1. Health readiness & liveness probes
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
    const ready = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(ready.body.data.database).toBe('up');

    const devUser = await prisma.user.findUniqueOrThrow({ where: { id: devUserId } });
    const pmUser = await prisma.user.findUniqueOrThrow({ where: { id: pmUserId } });
    const finUser = await prisma.user.findUniqueOrThrow({ where: { id: finUserId } });

    const devAgent = request.agent(app.getHttpServer());
    const pmAgent = request.agent(app.getHttpServer());
    const finAgent = request.agent(app.getHttpServer());

    // 2. Real local email+password logins (OPTIONAL policy in dev/test)
    await devAgent.post('/api/v1/auth/login').send({ email: devUser.email, password }).expect(201);
    await pmAgent.post('/api/v1/auth/login').send({ email: pmUser.email, password }).expect(201);
    await finAgent.post('/api/v1/auth/login').send({ email: finUser.email, password }).expect(201);

    // 3. PM creates task and assigns developer
    const codeSuffix = Date.now().toString().slice(-6);
    const taskRes = await pmAgent
      .post('/api/v1/tasks')
      .send({
        taskCode: `E2E-${codeSuffix}`,
        projectId,
        title: 'E2E Critical Task',
        priority: TaskPriority.HIGH,
      })
      .expect(201);
    taskId = taskRes.body.data.id as string;
    await pmAgent
      .put(`/api/v1/tasks/${taskId}/assignees`)
      .send({ employeeIds: [devEmpId] })
      .expect(200);

    // 4. Developer checks in, tracks break, checks out
    await devAgent.post('/api/v1/attendance/check-in').expect(201);
    await devAgent.post('/api/v1/attendance/break/start').expect(201);
    await devAgent.post('/api/v1/attendance/break/end').expect(201);
    const checkOutRes = await devAgent.post('/api/v1/attendance/check-out').expect(201);
    expect(checkOutRes.body.data.isIncomplete).toBe(false);

    // 5. Developer starts timer linked to task, stops it, submits weekly timesheet
    const startTimer = await devAgent
      .post('/api/v1/timers/start')
      .send({
        projectId,
        taskId,
        activityType: 'DEVELOPMENT',
        description: 'E2E timer execution',
        isBillable: true,
      })
      .expect(201);
    const workLogId = startTimer.body.data.workLog.id as string;

    await devAgent.post('/api/v1/timers/stop').send({ workLogId }).expect(201);

    const submitRes = await devAgent.post('/api/v1/timesheets/submit').send({}).expect(201);
    const submissionId = submitRes.body.data.id as string;

    // 6. PM approves weekly timesheet -> locks submission & work log
    const approval = await prisma.approval.findFirstOrThrow({
      where: { timesheetSubmissionId: submissionId },
    });
    expect(approval.assignedApproverId).toBe(pmEmpId);

    await pmAgent
      .post(`/api/v1/approvals/${approval.id}/approve`)
      .send({ comment: 'E2E approved' })
      .expect(201);

    await devAgent
      .patch(`/api/v1/work-logs/${workLogId}`)
      .send({ description: 'Should fail after lock' })
      .expect(403);

    // 7. Finance configures billing, issues invoice & records full payment, while blocked from HR leave
    await finAgent
      .put('/api/v1/finance/billing-configs')
      .send({
        projectId,
        billingModel: BillingModel.HOURLY,
        defaultHourlyRate: 2500,
        currency: 'INR',
      })
      .expect(200);

    const invRes = await finAgent
      .post('/api/v1/finance/invoices')
      .send({
        invoiceNumber: `E2E-INV-${codeSuffix}`,
        projectId,
        clientId,
        issueDate: '2026-12-14',
        dueDate: '2026-12-28',
        subtotalAmount: 2500,
        taxAmount: 450,
      })
      .expect(201);
    invoiceId = invRes.body.data.id as string;

    const payRes = await finAgent
      .post(`/api/v1/finance/invoices/${invoiceId}/payments`)
      .send({
        amount: 2950,
        paymentDate: '2026-12-14',
        referenceNumber: 'E2E-UTR-001',
      })
      .expect(201);
    expect(payRes.body.data.invoice.status).toBe('PAID');

    // Privacy check: Finance denied HR employee private contracts
    await finAgent.get(`/api/v1/employees/${devEmpId}/contracts`).expect(403);
  });
});
