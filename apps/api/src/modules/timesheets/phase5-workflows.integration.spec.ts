import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  AttendanceStatus,
  LeaveDurationType,
  ProjectStatus,
  SessionAuthState,
  TimesheetStatus,
  WorkLogStatus,
} from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { resolveIntegrationDbUrl } from '../../../test/test-db.util';
import { AppModule } from '../../app.module';

describe('Phase 5: Timer, Timesheets, Attendance, Leave & Approvals (Live Postgres HTTP Integration)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  let pmCookie = '';
  let hrCookie = '';
  let memberCookie = '';
  let peerCookie = '';
  let pmEmpId = '';
  let pmUserId = '';
  let hrEmpId = '';
  let memberEmpId = '';
  let memberUserId = '';
  let projectId = '';
  const createdSessionIds: string[] = [];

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
    const [hrEmp, peerEmp, dept, desig, empRole, pmRole] = await Promise.all([
      prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'DEV-EMP-002' } }),
      prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'DEV-EMP-004' } }),
      prisma.department.findFirstOrThrow(),
      prisma.designation.findFirstOrThrow(),
      prisma.role.findUniqueOrThrow({ where: { code: 'EMPLOYEE' } }),
      prisma.role.findUniqueOrThrow({ where: { code: 'PROJECT_MANAGER' } }),
    ]);

    const pmUser = await prisma.user.create({
      data: {
        email: `p5-pm-${suffix}@test.local`,
        passwordHash: 'not-used-session-direct',
        mustChangePassword: false,
        userRoles: { create: [{ roleId: empRole.id }, { roleId: pmRole.id }] },
      },
    });
    pmUserId = pmUser.id;

    const pmEmp = await prisma.employee.create({
      data: {
        userId: pmUser.id,
        employeeCode: `P5-PM-${suffix}`,
        fullName: 'Phase 5 Isolated PM',
        workEmail: `p5-pm-${suffix}@test.local`,
        departmentId: dept.id,
        designationId: desig.id,
        employmentType: 'FULL_TIME',
        joiningDate: new Date('2026-01-01'),
      },
    });

    const memberUser = await prisma.user.create({
      data: {
        email: `p5-member-${suffix}@test.local`,
        passwordHash: 'not-used-session-direct',
        mustChangePassword: false,
        userRoles: { create: [{ roleId: empRole.id }] },
      },
    });
    memberUserId = memberUser.id;

    const memberEmp = await prisma.employee.create({
      data: {
        userId: memberUser.id,
        employeeCode: `P5-MEM-${suffix}`,
        fullName: 'Phase 5 Isolated Member',
        workEmail: `p5-member-${suffix}@test.local`,
        departmentId: dept.id,
        designationId: desig.id,
        employmentType: 'FULL_TIME',
        reportingManagerId: pmEmp.id,
        joiningDate: new Date('2026-01-01'),
      },
    });

    pmEmpId = pmEmp.id;
    hrEmpId = hrEmp.id;
    memberEmpId = memberEmp.id;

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

    pmCookie = await createTestSession(pmUser.id);
    hrCookie = await createTestSession(hrEmp.userId!);
    memberCookie = await createTestSession(memberUser.id);
    peerCookie = await createTestSession(peerEmp.userId!);

    // Create dedicated test project and allocate isolated member
    const proj = await prisma.project.create({
      data: {
        projectCode: `P5-TEST-${suffix}`,
        name: 'Phase 5 Integration Project',
        projectManagerId: pmEmpId,
        status: ProjectStatus.ACTIVE,
        members: {
          create: [
            { employeeId: pmEmpId, projectRole: 'LEAD', assignedAt: new Date('2026-12-01') },
            { employeeId: memberEmpId, projectRole: 'DEV', assignedAt: new Date('2026-12-01') },
          ],
        },
      },
    });
    projectId = proj.id;
  });

  afterAll(async () => {
    const empIds = [memberEmpId, pmEmpId].filter(Boolean);
    const userIds = [memberUserId, pmUserId].filter(Boolean);

    // Clean up only ephemeral records created during this test suite
    await prisma.approval.deleteMany({
      where: {
        OR: [
          { timesheetSubmission: { employeeId: { in: empIds } } },
          { leaveRequest: { employeeId: { in: empIds } } },
          { correctionRequest: { employeeId: { in: empIds } } },
        ],
      },
    });
    await prisma.correctionRequest.deleteMany({ where: { employeeId: { in: empIds } } });
    await prisma.timeSession.deleteMany({
      where: {
        OR: [{ employeeId: { in: empIds } }, { workLog: { projectId } }],
      },
    });
    await prisma.workLog.deleteMany({
      where: {
        OR: [{ employeeId: { in: empIds } }, { projectId }],
      },
    });
    await prisma.timesheetSubmission.deleteMany({ where: { employeeId: { in: empIds } } });
    await prisma.attendanceRecord.deleteMany({ where: { employeeId: { in: empIds } } });
    await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: empIds } } });
    await prisma.notification.deleteMany({ where: { recipientUserId: { in: userIds } } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    if (memberEmpId) {
      await prisma.employee.deleteMany({ where: { id: memberEmpId } });
    }
    if (pmEmpId) {
      await prisma.employee.deleteMany({ where: { id: pmEmpId } });
    }
    if (createdSessionIds.length > 0) {
      await prisma.session.deleteMany({ where: { id: { in: createdSessionIds } } });
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
    if (app) await app.close();
  });

  it('enforces single active timer, pause/resume multi-sessions, weekly submission, rejection, and locking', async () => {
    // 1. Start timer
    const startRes = await request(app.getHttpServer())
      .post('/api/v1/timers/start')
      .set('Cookie', [memberCookie])
      .send({
        projectId,
        activityType: 'DEVELOPMENT',
        description: 'Build Phase 5 timer',
      })
      .expect(201);

    const workLogId = startRes.body.data.workLog.id as string;

    // 2. Second concurrent timer MUST fail with 409
    const dupRes = await request(app.getHttpServer())
      .post('/api/v1/timers/start')
      .set('Cookie', [memberCookie])
      .send({
        projectId,
        activityType: 'TESTING',
        description: 'Concurrent attempt',
      })
      .expect(409);
    expect(dupRes.body.error.code).toBe('TIMER_ALREADY_RUNNING');

    // 3. Pause -> Resume -> Stop creates 2 TimeSessions
    await request(app.getHttpServer())
      .post('/api/v1/timers/pause')
      .set('Cookie', [memberCookie])
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/timers/resume')
      .set('Cookie', [memberCookie])
      .send({ workLogId })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/timers/stop')
      .set('Cookie', [memberCookie])
      .send({ workLogId })
      .expect(201);

    const sessionsCount = await prisma.timeSession.count({ where: { workLogId } });
    expect(sessionsCount).toBe(2);

    // 4. Submit weekly timesheet
    const submitRes = await request(app.getHttpServer())
      .post('/api/v1/timesheets/submit')
      .set('Cookie', [memberCookie])
      .send({})
      .expect(201);
    expect(submitRes.body.data.status).toBe(TimesheetStatus.SUBMITTED);

    const approval = await prisma.approval.findFirstOrThrow({
      where: { timesheetSubmissionId: submitRes.body.data.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(approval.assignedApproverId).toBe(pmEmpId);

    // 5. Self-approval MUST fail with 403
    const selfApprove = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${approval.id}/approve`)
      .set('Cookie', [memberCookie])
      .send({})
      .expect(403);
    expect(selfApprove.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');

    // 6. PM reject without comment fails validation (400)
    await request(app.getHttpServer())
      .post(`/api/v1/approvals/${approval.id}/reject`)
      .set('Cookie', [pmCookie])
      .send({ comment: '' })
      .expect(400);

    // 7. PM rejects with comment -> returns WorkLog to REJECTED editable state
    await request(app.getHttpServer())
      .post(`/api/v1/approvals/${approval.id}/reject`)
      .set('Cookie', [pmCookie])
      .send({ comment: 'Please clarify description' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/api/v1/work-logs/${workLogId}`)
      .set('Cookie', [memberCookie])
      .send({ description: 'Clarified Phase 5 timer implementation' })
      .expect(200);

    // 8. Resubmit and PM approves -> WorkLog becomes LOCKED
    await request(app.getHttpServer())
      .post('/api/v1/timesheets/submit')
      .set('Cookie', [memberCookie])
      .send({})
      .expect(201);

    const secondApproval = await prisma.approval.findFirstOrThrow({
      where: { timesheetSubmissionId: submitRes.body.data.id, decision: 'PENDING' },
    });

    await request(app.getHttpServer())
      .post(`/api/v1/approvals/${secondApproval.id}/approve`)
      .set('Cookie', [pmCookie])
      .send({ comment: 'Looks good' })
      .expect(201);

    const lockedLog = await prisma.workLog.findUniqueOrThrow({ where: { id: workLogId } });
    expect(lockedLog.status).toBe(WorkLogStatus.LOCKED);

    // 9. Direct edit on locked WorkLog is blocked
    const lockedEdit = await request(app.getHttpServer())
      .patch(`/api/v1/work-logs/${workLogId}`)
      .set('Cookie', [memberCookie])
      .send({ description: 'Attempted post-lock edit' })
      .expect(403);
    expect(lockedEdit.body.error.code).toBe('WORKLOG_LOCKED');

    // 10. PM self-submission routes to non-self alternate reviewer (HR/Admin)
    await request(app.getHttpServer())
      .post('/api/v1/work-logs')
      .set('Cookie', [pmCookie])
      .send({
        projectId,
        workDate: '2026-12-14',
        durationSeconds: 1800,
        activityType: 'MANAGEMENT',
        description: 'PM sprint planning',
      })
      .expect(201);

    const pmSubmit = await request(app.getHttpServer())
      .post('/api/v1/timesheets/submit')
      .set('Cookie', [pmCookie])
      .send({ weekStartDate: '2026-12-14' })
      .expect(201);

    const pmApproval = await prisma.approval.findFirstOrThrow({
      where: { timesheetSubmissionId: pmSubmit.body.data.id },
    });
    expect(pmApproval.assignedApproverId).not.toBe(pmEmpId);
  });

  it('handles attendance breaks, check-out, correction preservation, and sanitized leave calendar', async () => {
    // Attendance check-in -> break -> open break blocks check-out -> end break -> check-out
    const checkInRes = await request(app.getHttpServer())
      .post('/api/v1/attendance/check-in')
      .set('Cookie', [memberCookie])
      .expect(201);
    const recordId = checkInRes.body.data.id as string;

    await request(app.getHttpServer())
      .post('/api/v1/attendance/break/start')
      .set('Cookie', [memberCookie])
      .expect(201);

    const blockedOut = await request(app.getHttpServer())
      .post('/api/v1/attendance/check-out')
      .set('Cookie', [memberCookie])
      .expect(400);
    expect(blockedOut.body.error.code).toBe('OPEN_BREAK_EXISTS');

    await request(app.getHttpServer())
      .post('/api/v1/attendance/break/end')
      .set('Cookie', [memberCookie])
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/attendance/check-out')
      .set('Cookie', [memberCookie])
      .expect(201);

    // Request attendance correction and verify original timestamps preserved after HR approval
    const beforeSess = await prisma.attendanceSession.findFirstOrThrow({
      where: { attendanceRecordId: recordId },
    });

    await request(app.getHttpServer())
      .post(`/api/v1/attendance/records/${recordId}/corrections`)
      .set('Cookie', [memberCookie])
      .send({
        proposedCheckInAt: '2026-12-14T04:00:00.000Z',
        proposedCheckOutAt: '2026-12-14T12:30:00.000Z',
        reason: 'Forgot to punch exact arrival at front desk',
      })
      .expect(201);

    const attApproval = await prisma.approval.findFirstOrThrow({
      where: {
        entityType: 'ATTENDANCE_CORRECTION',
        requesterEmployeeId: memberEmpId,
        decision: 'PENDING',
      },
    });
    expect(attApproval.assignedApproverId).toBe(hrEmpId);

    await request(app.getHttpServer())
      .post(`/api/v1/approvals/${attApproval.id}/approve`)
      .set('Cookie', [hrCookie])
      .send({ comment: 'Verified' })
      .expect(201);

    const afterSess = await prisma.attendanceSession.findUniqueOrThrow({
      where: { id: beforeSess.id },
    });
    const afterRec = await prisma.attendanceRecord.findUniqueOrThrow({ where: { id: recordId } });
    expect(afterSess.originalCheckInAt.toISOString()).toBe(
      beforeSess.originalCheckInAt.toISOString(),
    );
    expect(afterSess.effectiveCheckInAt.toISOString()).toBe('2026-12-14T04:00:00.000Z');
    expect(afterRec.status).toBe(AttendanceStatus.CORRECTED);

    // Leave request + sanitized calendar check
    const sickType = await prisma.leaveType.findUniqueOrThrow({ where: { code: 'SICK' } });
    const leaveRes = await request(app.getHttpServer())
      .post('/api/v1/leave/requests')
      .set('Cookie', [memberCookie])
      .send({
        leaveTypeId: sickType.id,
        startDate: '2026-12-22',
        endDate: '2026-12-22',
        durationType: LeaveDurationType.HALF_DAY_FIRST,
        reason: 'Private medical appointment',
      })
      .expect(201);

    const leaveApproval = await prisma.approval.findFirstOrThrow({
      where: { leaveRequestId: leaveRes.body.data.id },
    });
    await request(app.getHttpServer())
      .post(`/api/v1/approvals/${leaveApproval.id}/approve`)
      .set('Cookie', [hrCookie])
      .send({})
      .expect(201);

    // Non-HR peer (DEV-EMP-004 without LEAVE_READ_ALL) sees calendar entry WITHOUT private reason
    const peerCal = await request(app.getHttpServer())
      .get('/api/v1/leave/calendar?from=2026-12-20&to=2026-12-25')
      .set('Cookie', [peerCookie])
      .expect(200);

    const peerItem = peerCal.body.data.find((x: { id: string }) => x.id === leaveRes.body.data.id);
    expect(peerItem).toBeDefined();
    expect(peerItem.reason).toBeUndefined();
    expect(peerItem.leaveType).toBeUndefined();

    // HR sees full reason and leaveType
    const hrCal = await request(app.getHttpServer())
      .get('/api/v1/leave/calendar?from=2026-12-20&to=2026-12-25')
      .set('Cookie', [hrCookie])
      .expect(200);

    const hrItem = hrCal.body.data.find((x: { id: string }) => x.id === leaveRes.body.data.id);
    expect(hrItem.reason).toBe('Private medical appointment');
    expect(hrItem.leaveType.code).toBe('SICK');
  });
});
