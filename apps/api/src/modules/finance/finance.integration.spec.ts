import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  BillingModel,
  EmploymentType,
  InvoiceStatus,
  ProjectStatus,
  RoleCode,
  SessionAuthState,
} from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { resolveIntegrationDbUrl } from '../../../test/test-db.util';
import { AppModule } from '../../app.module';

describe('Phase 7: Finance Foundation & HR Privacy Isolation (Live Postgres HTTP Integration)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  let financeCookie = '';
  let empCookie = '';
  let financeUserId = '';
  let financeEmpId = '';
  let empId = '';
  let clientId = '';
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

    const emp = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'DEV-EMP-003' } });
    empId = emp.id;

    const financeRole = await prisma.role.findUniqueOrThrow({ where: { code: RoleCode.FINANCE } });
    const ts = Date.now();

    const finUser = await prisma.user.create({
      data: {
        email: `fin-test-${ts}@icms.local`,
        passwordHash: 'not-used-in-session-test',
        mustChangePassword: false,
        userRoles: { create: { roleId: financeRole.id } },
      },
    });
    financeUserId = finUser.id;

    const finEmp = await prisma.employee.create({
      data: {
        userId: finUser.id,
        employeeCode: `FIN-TEST-${ts}`,
        fullName: 'Finance Test User',
        workEmail: finUser.email,
        joiningDate: new Date('2026-12-01'),
        employmentType: EmploymentType.FULL_TIME,
      },
    });
    financeEmpId = finEmp.id;

    const createSession = async (userId: string) => {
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

    financeCookie = await createSession(finUser.id);
    empCookie = await createSession(emp.userId!);

    const client = await prisma.client.create({
      data: { clientCode: `FIN-CLI-${ts}`, name: 'Finance Test Client' },
    });
    clientId = client.id;

    const project = await prisma.project.create({
      data: {
        projectCode: `FIN-PRJ-${ts}`,
        name: 'Finance Test Project',
        clientId,
        projectManagerId: empId,
        status: ProjectStatus.ACTIVE,
        workLogs: {
          create: {
            employeeId: empId,
            workDate: new Date('2026-12-14'),
            activityType: 'DEVELOPMENT',
            description: 'Work for budget test',
            entryMode: 'MANUAL',
            status: 'COMPLETED',
            totalSeconds: 36000, // 10 hours
          },
        },
      },
    });
    projectId = project.id;
  });

  afterAll(async () => {
    await prisma.payment.deleteMany({ where: { invoice: { clientId } } });
    await prisma.invoice.deleteMany({ where: { clientId } });
    await prisma.quotation.deleteMany({ where: { clientId } });
    await prisma.expense.deleteMany({ where: { projectId } });
    await prisma.projectBudget.deleteMany({ where: { projectId } });
    await prisma.billingConfiguration.deleteMany({ where: { projectId } });
    await prisma.workLog.deleteMany({ where: { projectId } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    if (createdSessionIds.length > 0) {
      await prisma.session.deleteMany({ where: { id: { in: createdSessionIds } } });
    }
    if (financeEmpId) await prisma.employee.deleteMany({ where: { id: financeEmpId } });
    if (financeUserId) await prisma.user.deleteMany({ where: { id: financeUserId } });
    await prisma.$disconnect();
    if (app) await app.close();
  });

  it('supports billing configs, budgets, expenses, quotations, invoices, and payment status transitions', async () => {
    // 1. Billing Config (initially UNDECIDED / configurable)
    await request(app.getHttpServer())
      .put('/api/v1/finance/billing-configs')
      .set('Cookie', [financeCookie])
      .send({
        projectId,
        billingModel: BillingModel.HOURLY,
        currency: 'INR',
        defaultHourlyRate: 2500,
      })
      .expect(200);

    // 2. Project Budget (10h actual vs 12h budgeted = 83% >= 80% threshold)
    await request(app.getHttpServer())
      .put('/api/v1/finance/budgets')
      .set('Cookie', [financeCookie])
      .send({ projectId, budgetedHours: 12, budgetedAmount: 30000, alertThresholdPct: 80 })
      .expect(200);

    const budgetsRes = await request(app.getHttpServer())
      .get('/api/v1/finance/budgets')
      .set('Cookie', [financeCookie])
      .expect(200);
    const budgetRow = budgetsRes.body.data.find(
      (b: { projectId: string }) => b.projectId === projectId,
    );
    expect(budgetRow.actualHours).toBe(10);
    expect(budgetRow.hoursUtilizationPct).toBe(83);
    expect(budgetRow.thresholdExceeded).toBe(true);

    // 3. Expense & Quotation & Invoice -> Partial Payment -> Full Payment
    await request(app.getHttpServer())
      .post('/api/v1/finance/expenses')
      .set('Cookie', [financeCookie])
      .send({
        projectId,
        category: 'CLOUD',
        description: 'Staging DB host',
        amount: 4500,
        expenseDate: '2026-12-14',
      })
      .expect(201);

    const qtnRes = await request(app.getHttpServer())
      .post('/api/v1/finance/quotations')
      .set('Cookie', [financeCookie])
      .send({
        quotationNumber: `QTN-${Date.now()}`,
        clientId,
        projectId,
        title: 'Phase 1 Delivery Quote',
        totalAmount: 10000,
      })
      .expect(201);

    const invRes = await request(app.getHttpServer())
      .post('/api/v1/finance/invoices')
      .set('Cookie', [financeCookie])
      .send({
        invoiceNumber: `INV-${Date.now()}`,
        clientId,
        projectId,
        quotationId: qtnRes.body.data.id,
        subtotalAmount: 10000,
        taxAmount: 0,
        status: InvoiceStatus.ISSUED,
      })
      .expect(201);

    const invoiceId = invRes.body.data.id as string;

    const p1 = await request(app.getHttpServer())
      .post(`/api/v1/finance/invoices/${invoiceId}/payments`)
      .set('Cookie', [financeCookie])
      .send({ amount: 4000, paymentDate: '2026-12-14', paymentMethod: 'BANK_TRANSFER' })
      .expect(201);
    expect(p1.body.data.invoice.status).toBe(InvoiceStatus.PARTIALLY_PAID);

    const p2 = await request(app.getHttpServer())
      .post(`/api/v1/finance/invoices/${invoiceId}/payments`)
      .set('Cookie', [financeCookie])
      .send({ amount: 6000, paymentDate: '2026-12-14', paymentMethod: 'BANK_TRANSFER' })
      .expect(201);
    expect(p2.body.data.invoice.status).toBe(InvoiceStatus.PAID);
  });

  it('isolates FINANCE from private HR records and blocks EMPLOYEE from finance management', async () => {
    // FINANCE cannot access private employee contracts, documents, attendance, or leave reports
    await request(app.getHttpServer())
      .get(`/api/v1/employees/${empId}/contracts`)
      .set('Cookie', [financeCookie])
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/employees/${empId}/documents`)
      .set('Cookie', [financeCookie])
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/reports/attendance')
      .set('Cookie', [financeCookie])
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/reports/leave')
      .set('Cookie', [financeCookie])
      .expect(403);

    // EMPLOYEE cannot access finance invoices or billing configs
    await request(app.getHttpServer())
      .get('/api/v1/finance/invoices')
      .set('Cookie', [empCookie])
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/finance/billing-configs')
      .set('Cookie', [empCookie])
      .expect(403);
  });
});
