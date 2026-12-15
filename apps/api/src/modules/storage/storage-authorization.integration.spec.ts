import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ProjectStatus, SessionAuthState } from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { resolveIntegrationDbUrl } from '../../../test/test-db.util';
import { AppModule } from '../../app.module';

describe('Storage & File Authorization Integration (All 4 Modules)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tempUploadDir = '';

  let hrCookie = '';
  let pmCookie = '';
  let empCookie = '';
  let outsiderCookie = '';

  let pmEmpId = '';
  let empId = '';
  let outsiderEmpId = '';
  let projectId = '';
  let taskId = '';
  let expenseId = '';
  const userIds: string[] = [];
  const sessionIds: string[] = [];

  beforeAll(async () => {
    tempUploadDir = mkdtempSync(path.join(tmpdir(), 'icms-upload-int-'));
    process.env.NODE_ENV = 'test';
    process.env.STORAGE_DRIVER = 'local';
    process.env.STORAGE_LOCAL_DIR = tempUploadDir;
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
    const [dept, desig, hrRole, pmRole, empRole] = await Promise.all([
      prisma.department.findFirstOrThrow(),
      prisma.designation.findFirstOrThrow(),
      prisma.role.findUniqueOrThrow({ where: { code: 'HR_ADMIN' } }),
      prisma.role.findUniqueOrThrow({ where: { code: 'PROJECT_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { code: 'EMPLOYEE' } }),
    ]);

    const createActor = async (tag: string, roleIds: string[]) => {
      const user = await prisma.user.create({
        data: {
          email: `st-${tag}-${suffix}@test.local`,
          passwordHash: 'not-used-session-direct',
          mustChangePassword: false,
          userRoles: { create: roleIds.map((roleId) => ({ roleId })) },
        },
      });
      userIds.push(user.id);

      const emp = await prisma.employee.create({
        data: {
          userId: user.id,
          employeeCode: `ST-${tag.toUpperCase()}-${suffix}`,
          fullName: `Storage ${tag}`,
          workEmail: `st-${tag}-${suffix}@test.local`,
          departmentId: dept.id,
          designationId: desig.id,
          employmentType: 'FULL_TIME',
          joiningDate: new Date('2026-01-01'),
        },
      });

      const raw = randomBytes(24).toString('hex');
      const sess = await prisma.session.create({
        data: {
          userId: user.id,
          tokenHash: createHash('sha256').update(raw).digest('hex'),
          authState: SessionAuthState.AUTHENTICATED,
          expiresAt: new Date(Date.now() + 3600_000),
          lastActiveAt: new Date(),
        },
      });
      sessionIds.push(sess.id);
      return { empId: emp.id, cookie: `icms_sid=${raw}` };
    };

    const [hr, pm, emp, outsider] = await Promise.all([
      createActor('hr', [hrRole.id, empRole.id]),
      createActor('pm', [pmRole.id, empRole.id]),
      createActor('emp', [empRole.id]),
      createActor('out', [empRole.id]),
    ]);

    hrCookie = hr.cookie;
    pmCookie = pm.cookie;
    empCookie = emp.cookie;
    outsiderCookie = outsider.cookie;
    pmEmpId = pm.empId;
    empId = emp.empId;
    outsiderEmpId = outsider.empId;

    const proj = await prisma.project.create({
      data: {
        projectCode: `ST-PRJ-${suffix}`,
        name: 'Storage Auth Project',
        projectManagerId: pmEmpId,
        status: ProjectStatus.ACTIVE,
        members: {
          create: [
            { employeeId: pmEmpId, projectRole: 'LEAD', assignedAt: new Date('2026-12-01') },
            { employeeId: empId, projectRole: 'DEV', assignedAt: new Date('2026-12-01') },
          ],
        },
      },
    });
    projectId = proj.id;

    const task = await prisma.task.create({
      data: {
        taskCode: `ST-TSK-${suffix}`,
        projectId,
        title: 'Storage Attachment Task',
        createdById: pmEmpId,
      },
    });
    taskId = task.id;

    const expense = await prisma.expense.create({
      data: {
        projectId,
        incurredById: empId,
        category: 'SOFTWARE',
        description: 'Storage Receipt Test',
        amount: 1200,
        currency: 'INR',
        expenseDate: new Date('2026-12-14'),
      },
    });
    expenseId = expense.id;
  });

  afterAll(async () => {
    const empIds = [empId, outsiderEmpId, pmEmpId].filter(Boolean);
    if (expenseId) await prisma.expense.deleteMany({ where: { id: expenseId } });
    if (taskId) {
      await prisma.taskAttachment.deleteMany({ where: { taskId } });
      await prisma.task.deleteMany({ where: { id: taskId } });
    }
    if (projectId) {
      await prisma.projectDocument.deleteMany({ where: { projectId } });
      await prisma.project.deleteMany({ where: { id: projectId } });
    }
    if (empIds.length > 0) {
      await prisma.employeeDocument.deleteMany({ where: { employeeId: { in: empIds } } });
      await prisma.employee.deleteMany({ where: { id: { in: empIds } } });
    }
    if (sessionIds.length > 0) {
      await prisma.session.deleteMany({ where: { id: { in: sessionIds } } });
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
    if (app) await app.close();
    if (tempUploadDir) rmSync(tempUploadDir, { recursive: true, force: true });
  });

  it('enforces validation, authorized upload/download/delete, and isolation across all 4 modules', async () => {
    const validPdf = Buffer.from('%PDF-1.7 verified icms payload');
    const badSvg = Buffer.from('<svg onload="alert(1)"></svg>');

    // Reject dangerous signature even with .pdf name
    await request(app.getHttpServer())
      .post(`/api/v1/employees/${empId}/documents`)
      .set('Cookie', [hrCookie])
      .field('category', 'ID_PROOF')
      .attach('file', badSvg, { filename: 'spoof.pdf', contentType: 'application/pdf' })
      .expect(400);

    // 1. Employee document lifecycle + isolation
    const empDocUp = await request(app.getHttpServer())
      .post(`/api/v1/employees/${empId}/documents`)
      .set('Cookie', [hrCookie])
      .field('category', 'ID_PROOF')
      .attach('file', validPdf, { filename: 'id-proof.pdf', contentType: 'application/pdf' })
      .expect(201);
    const empDocId = empDocUp.body.data.id as string;

    await request(app.getHttpServer())
      .get(`/api/v1/employees/${empId}/documents/${empDocId}/download`)
      .set('Cookie', [outsiderCookie])
      .expect(403);

    const empDl = await request(app.getHttpServer())
      .get(`/api/v1/employees/${empId}/documents/${empDocId}/download`)
      .set('Cookie', [empCookie])
      .expect(200);
    expect(empDl.headers['cache-control']).toContain('private');
    expect(empDl.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(empDl.body).equals(validPdf)).toBe(true);

    await request(app.getHttpServer())
      .delete(`/api/v1/employees/${empId}/documents/${empDocId}`)
      .set('Cookie', [hrCookie])
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/employees/${empId}/documents/${empDocId}/download`)
      .set('Cookie', [hrCookie])
      .expect(404);

    // 2. Project document lifecycle + isolation
    const projDocUp = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/documents`)
      .set('Cookie', [pmCookie])
      .field('title', 'Architecture Spec')
      .field('docType', 'SPEC')
      .attach('file', validPdf, { filename: 'spec.pdf', contentType: 'application/pdf' })
      .expect(201);
    const projDocId = projDocUp.body.data.id as string;

    await request(app.getHttpServer())
      .get(`/api/v1/projects/${projectId}/documents/${projDocId}/download`)
      .set('Cookie', [outsiderCookie])
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/projects/${projectId}/documents/${projDocId}/download`)
      .set('Cookie', [empCookie])
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${projectId}/documents/${projDocId}`)
      .set('Cookie', [pmCookie])
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/projects/${projectId}/documents/${projDocId}/download`)
      .set('Cookie', [pmCookie])
      .expect(404);

    // 3. Task attachment lifecycle + isolation
    await request(app.getHttpServer())
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set('Cookie', [empCookie])
      .attach('file', validPdf, { filename: 'task-note.pdf', contentType: 'application/pdf' })
      .expect(403);

    const taskAttUp = await request(app.getHttpServer())
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set('Cookie', [pmCookie])
      .attach('file', validPdf, { filename: 'task-note.pdf', contentType: 'application/pdf' })
      .expect(201);
    const attId = taskAttUp.body.data.id as string;

    await request(app.getHttpServer())
      .get(`/api/v1/tasks/${taskId}/attachments/${attId}/download`)
      .set('Cookie', [outsiderCookie])
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/tasks/${taskId}/attachments/${attId}/download`)
      .set('Cookie', [empCookie])
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/api/v1/tasks/${taskId}/attachments/${attId}`)
      .set('Cookie', [pmCookie])
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/tasks/${taskId}/attachments/${attId}/download`)
      .set('Cookie', [pmCookie])
      .expect(404);

    // 4. Expense receipt lifecycle + isolation
    await request(app.getHttpServer())
      .post(`/api/v1/finance/expenses/${expenseId}/receipt`)
      .set('Cookie', [outsiderCookie])
      .attach('file', validPdf, { filename: 'receipt.pdf', contentType: 'application/pdf' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/finance/expenses/${expenseId}/receipt`)
      .set('Cookie', [empCookie])
      .attach('file', validPdf, { filename: 'receipt.pdf', contentType: 'application/pdf' })
      .expect(201);

    await request(app.getHttpServer())
      .get(`/api/v1/finance/expenses/${expenseId}/receipt/download`)
      .set('Cookie', [outsiderCookie])
      .expect(403);

    const recDl = await request(app.getHttpServer())
      .get(`/api/v1/finance/expenses/${expenseId}/receipt/download`)
      .set('Cookie', [empCookie])
      .expect(200);
    expect(recDl.headers['content-type']).toContain('application/pdf');
    expect(recDl.headers['cache-control']).toContain('private');

    await request(app.getHttpServer())
      .delete(`/api/v1/finance/expenses/${expenseId}/receipt`)
      .set('Cookie', [empCookie])
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/finance/expenses/${expenseId}/receipt/download`)
      .set('Cookie', [empCookie])
      .expect(404);
  });
});
