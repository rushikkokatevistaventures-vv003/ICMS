import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  DEFAULT_ROLE_PERMISSIONS,
  ProjectStatus,
  RoleCode,
  SessionAuthState,
  TaskStatus,
  UserStatus,
} from '@icms/shared';
import cookieParser from 'cookie-parser';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';

describe('Tasks Module (HTTP Integration)', () => {
  let app: INestApplication;

  const pmToken = 'pm-tasks-token';
  const empToken = 'emp-tasks-token';
  const pmEmpId = '11111111-1111-4111-8111-111111111111';
  const empId = '22222222-2222-4222-8222-222222222222';
  const projectId = '33333333-3333-4333-8333-333333333333';
  const task1Id = '44444444-4444-4444-8444-444444444444';
  const task2Id = '55555555-5555-4555-8555-555555555555';

  const statusHistoryRecords: Array<Record<string, unknown>> = [];
  const tasksMap = new Map<string, Record<string, unknown>>();
  const dependencies: Array<{ taskId: string; dependsOnTaskId: string }> = [];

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
          return buildSession(empToken, RoleCode.EMPLOYEE, empId, 'u-emp');
        }
        return null;
      }),
      update: jest.fn(),
    },
    project: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        if (where.id !== projectId) return null;
        return {
          id: projectId,
          projectCode: 'PRJ-0001',
          projectManagerId: pmEmpId,
          status: ProjectStatus.ACTIVE,
          members: [{ employeeId: pmEmpId }, { employeeId: empId }],
        };
      }),
    },
    task: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string } }) => {
        const t = where.id ? tasksMap.get(where.id) : null;
        if (!t) return null;
        return {
          ...t,
          project: { projectManagerId: pmEmpId },
          assignments: [{ employeeId: empId }],
          dependencies: dependencies
            .filter((d) => d.taskId === t.id)
            .map((d) => ({
              dependsOnTask: tasksMap.get(d.dependsOnTaskId),
            })),
        };
      }),
      findFirst: jest.fn(async ({ where }: { where: { id: string; projectId: string } }) => {
        const t = tasksMap.get(where.id);
        return t && t.projectId === where.projectId ? t : null;
      }),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const t = tasksMap.get(where.id)!;
          Object.assign(t, data);
          return t;
        },
      ),
    },
    taskStatusHistory: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        statusHistoryRecords.push(data);
        return data;
      }),
    },
    taskDependency: {
      findMany: jest.fn(async () => dependencies),
      upsert: jest.fn(
        async ({ create }: { create: { taskId: string; dependsOnTaskId: string } }) => {
          dependencies.push({ taskId: create.taskId, dependsOnTaskId: create.dependsOnTaskId });
          return create;
        },
      ),
    },
  };

  beforeAll(async () => {
    tasksMap.set(task1Id, {
      id: task1Id,
      taskCode: 'PRJ1-101',
      projectId,
      title: 'Design Schema',
      status: TaskStatus.TODO,
    });
    tasksMap.set(task2Id, {
      id: task2Id,
      taskCode: 'PRJ1-102',
      projectId,
      title: 'Implement Service',
      status: TaskStatus.TODO,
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

  it('adds dependency, rejects circular cycle, and blocks status transition until blocker is DONE', async () => {
    // 1. Add task2 depends on task1
    await request(app.getHttpServer())
      .post(`/api/v1/tasks/${task2Id}/dependencies`)
      .set('Cookie', [`icms_sid=${pmToken}`])
      .send({ dependsOnTaskId: task1Id })
      .expect(201);

    // 2. Adding reverse dependency (task1 depends on task2) fails as circular cycle
    const cycleRes = await request(app.getHttpServer())
      .post(`/api/v1/tasks/${task1Id}/dependencies`)
      .set('Cookie', [`icms_sid=${pmToken}`])
      .send({ dependsOnTaskId: task2Id })
      .expect(400);
    expect(cycleRes.body.error.code).toBe('CIRCULAR_TASK_DEPENDENCY');

    // 3. Employee cannot move task2 to IN_PROGRESS while task1 is TODO
    const blockedRes = await request(app.getHttpServer())
      .patch(`/api/v1/tasks/${task2Id}/status`)
      .set('Cookie', [`icms_sid=${empToken}`])
      .send({ status: TaskStatus.IN_PROGRESS })
      .expect(400);
    expect(blockedRes.body.error.code).toBe('TASK_BLOCKED_BY_DEPENDENCY');

    // 4. Employee moves task1 to DONE -> appends TaskStatusHistory
    await request(app.getHttpServer())
      .patch(`/api/v1/tasks/${task1Id}/status`)
      .set('Cookie', [`icms_sid=${empToken}`])
      .send({ status: TaskStatus.DONE })
      .expect(200);

    expect(statusHistoryRecords).toHaveLength(1);
    expect(statusHistoryRecords[0]).toMatchObject({
      taskId: task1Id,
      fromStatus: TaskStatus.TODO,
      toStatus: TaskStatus.DONE,
    });

    // 5. Now task2 can transition to IN_PROGRESS
    await request(app.getHttpServer())
      .patch(`/api/v1/tasks/${task2Id}/status`)
      .set('Cookie', [`icms_sid=${empToken}`])
      .send({ status: TaskStatus.IN_PROGRESS })
      .expect(200);
  });
});
