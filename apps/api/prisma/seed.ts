import {
  ApprovalEntityType,
  ApprovalStatus,
  AttendanceStatus,
  BillingModel,
  ClientStatus,
  ContractStatus,
  DEFAULT_ROLE_PERMISSIONS,
  DeliverableStatus,
  EmploymentStatus,
  EmploymentType,
  ExpenseStatus,
  InteractionType,
  InvoiceStatus,
  LeadStage,
  LeaveCategory,
  LeaveDurationType,
  LeaveRequestStatus,
  MilestoneStatus,
  PERMISSIONS,
  ProjectStatus,
  RoleCode,
  TaskPriority,
  TaskStatus,
  TimesheetStatus,
  WorkLogEntryMode,
  WorkLogStatus,
} from '@icms/shared';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadRootEnvIfNeeded(): void {
  if (process.env.DATABASE_URL && process.env.DIRECT_URL) return;
  const candidate = resolve(__dirname, '../../../.env');
  if (!existsSync(candidate)) return;
  for (const line of readFileSync(candidate, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const rawVal = trimmed.slice(eqIdx + 1).trim();
    const unquoted =
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
        ? rawVal.slice(1, -1)
        : rawVal;
    if (!(key in process.env)) {
      process.env[key] = unquoted;
    }
  }
}

loadRootEnvIfNeeded();
if (!process.env.DIRECT_URL && process.env.DATABASE_URL) {
  process.env.DIRECT_URL = process.env.DATABASE_URL;
}

const prisma = new PrismaClient();

const ROLE_META: Record<RoleCode, { name: string; description: string }> = {
  [RoleCode.SUPER_ADMIN]: {
    name: 'Super Admin',
    description:
      'Full platform configuration, user provisioning, audit logs, and fallback approvals.',
  },
  [RoleCode.HR_ADMIN]: {
    name: 'HR / Admin',
    description: 'Employee lifecycle, contracts, attendance oversight, and leave approvals.',
  },
  [RoleCode.PROJECT_MANAGER]: {
    name: 'Project Manager',
    description: 'Assigned projects, team allocation, task delivery, and timesheet approvals.',
  },
  [RoleCode.EMPLOYEE]: {
    name: 'Employee',
    description: 'Self-service attendance, time tracking, tasks, and leave requests.',
  },
  [RoleCode.FINANCE]: {
    name: 'Finance',
    description:
      'Project budgets, expenses, billing configurations, quotations, invoices, and payments.',
  },
};

const LEAVE_TYPES: Array<{ code: LeaveCategory; name: string }> = [
  { code: LeaveCategory.CASUAL, name: 'Casual Leave' },
  { code: LeaveCategory.SICK, name: 'Sick Leave' },
  { code: LeaveCategory.PAID, name: 'Paid Leave' },
  { code: LeaveCategory.UNPAID, name: 'Unpaid Leave' },
  { code: LeaveCategory.EMERGENCY, name: 'Emergency Leave' },
  { code: LeaveCategory.OTHER, name: 'Other Leave' },
];

async function seedSystemMetadata() {
  for (const key of Object.values(PERMISSIONS)) {
    const [moduleName] = key.split(':');
    await prisma.permission.upsert({
      where: { key },
      update: { module: moduleName ?? 'system' },
      create: {
        key,
        module: moduleName ?? 'system',
        description: `Permission ${key}`,
      },
    });
  }

  const allPermissions = await prisma.permission.findMany();
  const permIdByKey = new Map(allPermissions.map((p) => [p.key, p.id]));

  for (const roleCode of Object.values(RoleCode)) {
    const meta = ROLE_META[roleCode];
    const role = await prisma.role.upsert({
      where: { code: roleCode },
      update: { name: meta.name, description: meta.description },
      create: {
        code: roleCode,
        name: meta.name,
        description: meta.description,
        isSystem: true,
      },
    });

    const allowedPermIds: string[] = [];
    for (const key of DEFAULT_ROLE_PERMISSIONS[roleCode]) {
      const permissionId = permIdByKey.get(key);
      if (!permissionId) continue;
      allowedPermIds.push(permissionId);
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }

    await prisma.rolePermission.deleteMany({
      where: {
        roleId: role.id,
        permissionId: { notIn: allowedPermIds },
      },
    });
  }

  for (const lt of LEAVE_TYPES) {
    await prisma.leaveType.upsert({
      where: { code: lt.code },
      update: { name: lt.name },
      create: { code: lt.code, name: lt.name, isActive: true },
    });
  }

  await prisma.companySetting.upsert({
    where: { key: 'timezone' },
    update: {},
    create: {
      key: 'timezone',
      value: 'Asia/Kolkata',
      description: 'Primary business timezone for attendance and weekly timesheets',
    },
  });

  const defaultMfaPolicy =
    process.env.NODE_ENV === 'production'
      ? { mode: 'ROLE_BASED', mandatoryRoles: [RoleCode.SUPER_ADMIN, RoleCode.HR_ADMIN] }
      : { mode: 'OPTIONAL', mandatoryRoles: [] };

  await prisma.companySetting.upsert({
    where: { key: 'security.mfa_policy' },
    update: {},
    create: {
      key: 'security.mfa_policy',
      value: defaultMfaPolicy,
      description: 'Company-wide MFA enforcement policy (OPTIONAL in dev, ROLE_BASED in prod)',
    },
  });
}

/**
 * Clearly identified DEVELOPMENT / STAGING demonstration data.
 * Strictly gated so production environments never receive sample accounts or demo records.
 */
async function seedDevData() {
  const appEnv = process.env.APP_ENV;
  const isStaging = appEnv === 'staging';
  const isProductionTarget =
    appEnv === 'production' || (process.env.NODE_ENV === 'production' && !isStaging);

  if (isProductionTarget || process.env.SEED_DEV_DATA !== 'true') {
    console.log(
      'Skipping development/staging seed data (set SEED_DEV_DATA=true in dev or APP_ENV=staging to enable).',
    );
    return;
  }

  let devPassword: string;
  if (isStaging) {
    const configuredStagingPassword =
      process.env.STAGING_SEED_PASSWORD ?? process.env.DEV_SEED_PASSWORD ?? '';
    if (configuredStagingPassword.trim().length < 12) {
      throw new Error(
        'STAGING_SEED_PASSWORD (or DEV_SEED_PASSWORD) of at least 12 characters is required when APP_ENV=staging.',
      );
    }
    devPassword = configuredStagingPassword.trim();
  } else {
    devPassword = process.env.DEV_SEED_PASSWORD ?? 'DevOnlyPass#2026!';
  }
  const passwordHash = await argon2.hash(devPassword, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });

  // 1. Departments & Designations
  const engDept = await prisma.department.upsert({
    where: { code: 'ENG' },
    update: {},
    create: { code: 'ENG', name: 'Engineering' },
  });
  const hrDept = await prisma.department.upsert({
    where: { code: 'HR' },
    update: {},
    create: { code: 'HR', name: 'Human Resources' },
  });
  const finDept = await prisma.department.upsert({
    where: { code: 'FIN' },
    update: {},
    create: { code: 'FIN', name: 'Finance & Commercial' },
  });

  const pmDesig = await prisma.designation.upsert({
    where: { title: 'Technical Project Manager' },
    update: {},
    create: { title: 'Technical Project Manager', level: 4 },
  });
  const engDesig = await prisma.designation.upsert({
    where: { title: 'Software Engineer' },
    update: {},
    create: { title: 'Software Engineer', level: 2 },
  });
  const hrDesig = await prisma.designation.upsert({
    where: { title: 'HR Administrator' },
    update: {},
    create: { title: 'HR Administrator', level: 3 },
  });
  const finDesig = await prisma.designation.upsert({
    where: { title: 'Finance Specialist' },
    update: {},
    create: { title: 'Finance Specialist', level: 3 },
  });

  const roles = await prisma.role.findMany();
  const roleIdByCode = new Map(roles.map((r) => [r.code as RoleCode, r.id]));

  const devAccounts = [
    {
      email: 'dev-admin@icms.local',
      employeeCode: 'DEV-EMP-001',
      fullName: '[DEMO] Super Admin',
      roleCodes: [RoleCode.SUPER_ADMIN],
      departmentId: engDept.id,
      designationId: pmDesig.id,
      employmentType: EmploymentType.FULL_TIME,
    },
    {
      email: 'dev-hr@icms.local',
      employeeCode: 'DEV-EMP-002',
      fullName: '[DEMO] HR Admin',
      roleCodes: [RoleCode.HR_ADMIN, RoleCode.EMPLOYEE],
      departmentId: hrDept.id,
      designationId: hrDesig.id,
      employmentType: EmploymentType.FULL_TIME,
    },
    {
      email: 'dev-pm@icms.local',
      employeeCode: 'DEV-EMP-005',
      fullName: '[DEMO] Project Manager',
      roleCodes: [RoleCode.PROJECT_MANAGER, RoleCode.EMPLOYEE],
      departmentId: engDept.id,
      designationId: pmDesig.id,
      employmentType: EmploymentType.FULL_TIME,
    },
    {
      email: 'dev-engineer@icms.local',
      employeeCode: 'DEV-EMP-003',
      fullName: '[DEMO] Full-Time Member',
      roleCodes: [RoleCode.EMPLOYEE],
      departmentId: engDept.id,
      designationId: engDesig.id,
      employmentType: EmploymentType.FULL_TIME,
    },
    {
      email: 'dev-finance@icms.local',
      employeeCode: 'DEV-EMP-006',
      fullName: '[DEMO] Finance Lead',
      roleCodes: [RoleCode.FINANCE],
      departmentId: finDept.id,
      designationId: finDesig.id,
      employmentType: EmploymentType.FULL_TIME,
    },
    {
      email: 'dev-intern@icms.local',
      employeeCode: 'DEV-EMP-004',
      fullName: '[DEMO] Intern Member',
      roleCodes: [RoleCode.EMPLOYEE],
      departmentId: engDept.id,
      designationId: engDesig.id,
      employmentType: EmploymentType.INTERN,
    },
    {
      email: 'dev-freelancer@icms.local',
      employeeCode: 'DEV-EMP-007',
      fullName: '[DEMO] Freelance Specialist',
      roleCodes: [RoleCode.EMPLOYEE],
      departmentId: engDept.id,
      designationId: engDesig.id,
      employmentType: EmploymentType.FREELANCER,
    },
  ];

  const empByCode = new Map<string, string>();

  for (const acc of devAccounts) {
    const user = await prisma.user.upsert({
      where: { email: acc.email },
      update: { passwordHash, mustChangePassword: false },
      create: {
        email: acc.email,
        passwordHash,
        mustChangePassword: false,
      },
    });

    for (const rc of acc.roleCodes) {
      const roleId = roleIdByCode.get(rc);
      if (!roleId) continue;
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId } },
        update: {},
        create: { userId: user.id, roleId },
      });
    }

    const emp = await prisma.employee.upsert({
      where: { employeeCode: acc.employeeCode },
      update: { fullName: acc.fullName, userId: user.id },
      create: {
        userId: user.id,
        employeeCode: acc.employeeCode,
        fullName: acc.fullName,
        workEmail: acc.email,
        departmentId: acc.departmentId,
        designationId: acc.designationId,
        joiningDate: new Date('2026-01-01'),
        employmentType: acc.employmentType,
        employmentStatus: EmploymentStatus.ACTIVE,
      },
    });
    empByCode.set(acc.employeeCode, emp.id);
  }

  const pmEmpId = empByCode.get('DEV-EMP-005')!;
  const memberEmpId = empByCode.get('DEV-EMP-003')!;
  const internEmpId = empByCode.get('DEV-EMP-004')!;
  const freelancerEmpId = empByCode.get('DEV-EMP-007')!;
  const hrEmpId = empByCode.get('DEV-EMP-002')!;

  // Set reporting managers
  await prisma.employee.updateMany({
    where: { id: { in: [memberEmpId, internEmpId, freelancerEmpId] }, reportingManagerId: null },
    data: { reportingManagerId: pmEmpId },
  });

  // Sample Contracts (idempotent check)
  const existingContracts = await prisma.employmentContract.count({
    where: { employeeId: memberEmpId },
  });
  if (existingContracts === 0) {
    await prisma.employmentContract.createMany({
      data: [
        {
          employeeId: memberEmpId,
          contractType: EmploymentType.FULL_TIME,
          title: '[DEMO] Full-Time Employment Agreement 2026',
          startDate: new Date('2026-01-01'),
          compensationAmount: 95000,
          compensationCurrency: 'INR',
          compensationCycle: 'MONTHLY',
          status: ContractStatus.ACTIVE,
        },
        {
          employeeId: internEmpId,
          contractType: EmploymentType.INTERN,
          title: '[DEMO] 6-Month Engineering Internship',
          startDate: new Date('2026-09-01'),
          endDate: new Date('2027-02-28'),
          compensationAmount: 20000,
          compensationCurrency: 'INR',
          compensationCycle: 'STIPEND',
          status: ContractStatus.ACTIVE,
        },
        {
          employeeId: freelancerEmpId,
          contractType: EmploymentType.FREELANCER,
          title: '[DEMO] UI/UX Consulting Retainer',
          startDate: new Date('2026-10-01'),
          compensationAmount: 1800,
          compensationCurrency: 'INR',
          compensationCycle: 'HOURLY',
          status: ContractStatus.ACTIVE,
        },
      ],
    });
  }

  // 2. CRM Demo Data
  const client = await prisma.client.upsert({
    where: { clientCode: 'DEMO-CLI-01' },
    update: {},
    create: {
      clientCode: 'DEMO-CLI-01',
      name: '[DEMO] Northstar Software Labs',
      industry: 'SaaS & Cloud',
      website: 'https://demo-client.example.invalid',
      status: ClientStatus.ACTIVE,
      accountOwnerId: pmEmpId,
      notes: 'Sample development client for UI walkthrough.',
    },
  });

  const existingContacts = await prisma.clientContact.count({ where: { clientId: client.id } });
  if (existingContacts === 0) {
    const contact = await prisma.clientContact.create({
      data: {
        clientId: client.id,
        fullName: '[DEMO] Primary Client Contact',
        roleTitle: 'Product Director',
        email: 'demo-contact@example.invalid',
        phone: '+91-90000-00001',
        isPrimary: true,
      },
    });
    await prisma.interaction.create({
      data: {
        clientId: client.id,
        clientContactId: contact.id,
        type: InteractionType.MEETING,
        subject: '[DEMO] Phase 1 Discovery & Architecture Alignment',
        summary: 'Reviewed core operational workflows and milestone timeline.',
        occurredAt: new Date('2026-12-10T09:00:00.000Z'),
        followUpAt: new Date('2026-12-18T09:00:00.000Z'),
        recordedById: pmEmpId,
      },
    });
  }

  const existingLeads = await prisma.lead.count({ where: { title: { startsWith: '[DEMO]' } } });
  if (existingLeads === 0) {
    await prisma.lead.create({
      data: {
        title: '[DEMO] Mobile Companion App Proposal',
        companyName: '[DEMO] Horizon Logistics',
        contactName: '[DEMO] Prospect Stakeholder',
        contactEmail: 'demo-prospect@example.invalid',
        source: 'REFERRAL',
        stage: LeadStage.PROPOSAL_SENT,
        estimatedValue: 450000,
        ownerId: pmEmpId,
        requirementsSummary: 'Fleet tracking web & mobile dashboard.',
      },
    });
  }

  // 3. Projects Demo Data
  const project1 = await prisma.project.upsert({
    where: { projectCode: 'DEMO-PRJ-01' },
    update: {},
    create: {
      projectCode: 'DEMO-PRJ-01',
      name: '[DEMO] Client Operations Portal',
      description: 'Sample active client delivery project.',
      clientId: client.id,
      projectManagerId: pmEmpId,
      status: ProjectStatus.ACTIVE,
      startDate: new Date('2026-11-15'),
      deadline: new Date('2027-01-31'),
      estimatedHours: 160,
      isBillableDefault: true,
    },
  });

  const project2 = await prisma.project.upsert({
    where: { projectCode: 'DEMO-PRJ-02' },
    update: {},
    create: {
      projectCode: 'DEMO-PRJ-02',
      name: '[DEMO] Internal Automation Toolkit',
      description: 'Internal non-billable engineering project.',
      projectManagerId: pmEmpId,
      status: ProjectStatus.PLANNED,
      startDate: new Date('2026-12-01'),
      deadline: new Date('2027-03-01'),
      estimatedHours: 80,
      isBillableDefault: false,
    },
  });

  for (const [projId, empId, role, pct] of [
    [project1.id, pmEmpId, 'LEAD', 40],
    [project1.id, memberEmpId, 'DEVELOPER', 80],
    [project1.id, internEmpId, 'DEVELOPER', 60],
    [project2.id, pmEmpId, 'LEAD', 20],
    [project2.id, freelancerEmpId, 'DESIGNER', 50],
  ] as const) {
    const active = await prisma.projectMember.findFirst({
      where: { projectId: projId, employeeId: empId, isActive: true },
    });
    if (!active) {
      await prisma.projectMember.create({
        data: {
          projectId: projId,
          employeeId: empId,
          projectRole: role,
          allocationPercent: pct,
          assignedAt: new Date('2026-11-15'),
          isActive: true,
        },
      });
    }
  }

  const existingMilestones = await prisma.milestone.count({ where: { projectId: project1.id } });
  if (existingMilestones === 0) {
    const ms1 = await prisma.milestone.create({
      data: {
        projectId: project1.id,
        title: '[DEMO] Core API & Auth Milestone',
        dueDate: new Date('2026-12-20'),
        status: MilestoneStatus.IN_PROGRESS,
        sortOrder: 1,
      },
    });
    await prisma.deliverable.create({
      data: {
        projectId: project1.id,
        milestoneId: ms1.id,
        title: '[DEMO] RBAC & Audit Module Sign-off',
        dueDate: new Date('2026-12-20'),
        status: DeliverableStatus.IN_PROGRESS,
      },
    });
    await prisma.projectDocument.create({
      data: {
        projectId: project1.id,
        title: '[DEMO] System Architecture Reference',
        docType: 'ARCHITECTURE',
        externalUrl: 'https://example.invalid/demo-architecture',
        uploadedById: pmEmpId,
      },
    });
  }

  // 4. Tasks Demo Data
  const demoTask1 = await prisma.task.upsert({
    where: { taskCode: 'DEMO-101' },
    update: {},
    create: {
      taskCode: 'DEMO-101',
      projectId: project1.id,
      title: '[DEMO] Implement session authentication',
      description: 'Argon2id + HttpOnly session cookie workflow.',
      priority: TaskPriority.HIGH,
      status: TaskStatus.DONE,
      dueDate: new Date('2026-12-10'),
      estimatedHours: 8,
      createdById: pmEmpId,
      completedAt: new Date('2026-12-09T10:00:00.000Z'),
    },
  });

  const demoTask2 = await prisma.task.upsert({
    where: { taskCode: 'DEMO-102' },
    update: {},
    create: {
      taskCode: 'DEMO-102',
      projectId: project1.id,
      title: '[DEMO] Build Kanban board filters',
      description: 'Filter tasks by assignee, priority, and overdue status.',
      priority: TaskPriority.MEDIUM,
      status: TaskStatus.IN_PROGRESS,
      dueDate: new Date('2026-12-18'),
      estimatedHours: 12,
      createdById: pmEmpId,
    },
  });

  const demoTask3 = await prisma.task.upsert({
    where: { taskCode: 'DEMO-103' },
    update: {},
    create: {
      taskCode: 'DEMO-103',
      projectId: project1.id,
      title: '[DEMO] Finalize deployment checklist (Overdue)',
      priority: TaskPriority.URGENT,
      status: TaskStatus.BLOCKED,
      dueDate: new Date('2026-12-12'),
      estimatedHours: 4,
      createdById: pmEmpId,
    },
  });

  for (const [taskId, empId] of [
    [demoTask1.id, memberEmpId],
    [demoTask2.id, memberEmpId],
    [demoTask3.id, internEmpId],
  ] as const) {
    await prisma.taskAssignment.upsert({
      where: { taskId_employeeId: { taskId, employeeId: empId } },
      update: {},
      create: { taskId, employeeId: empId, assignedById: pmEmpId },
    });
  }

  await prisma.taskDependency.upsert({
    where: {
      taskId_dependsOnTaskId: { taskId: demoTask3.id, dependsOnTaskId: demoTask2.id },
    },
    update: {},
    create: { taskId: demoTask3.id, dependsOnTaskId: demoTask2.id },
  });

  // 5. Timesheet Demo Data (Current week logs + Previous week SUBMITTED awaiting PM approval)
  const existingLogs = await prisma.workLog.count({ where: { projectId: project1.id } });
  if (existingLogs === 0) {
    await prisma.workLog.create({
      data: {
        employeeId: memberEmpId,
        projectId: project1.id,
        taskId: demoTask2.id,
        workDate: new Date('2026-12-14'),
        activityType: 'DEVELOPMENT',
        description: '[DEMO] Built task board column filtering',
        isBillable: true,
        entryMode: WorkLogEntryMode.TIMER,
        status: WorkLogStatus.COMPLETED,
        totalSeconds: 9000, // 2h 30m
        timeSessions: {
          create: {
            employeeId: memberEmpId,
            startedAt: new Date('2026-12-14T04:00:00.000Z'),
            endedAt: new Date('2026-12-14T06:30:00.000Z'),
            durationSeconds: 9000,
            source: 'TIMER',
          },
        },
      },
    });

    const prevSub = await prisma.timesheetSubmission.create({
      data: {
        employeeId: memberEmpId,
        weekStartDate: new Date('2026-12-07'),
        weekEndDate: new Date('2026-12-13'),
        totalSeconds: 28800, // 8h
        billableSeconds: 28800,
        status: TimesheetStatus.SUBMITTED,
        submittedAt: new Date('2026-12-13T12:00:00.000Z'),
      },
    });

    await prisma.workLog.create({
      data: {
        employeeId: memberEmpId,
        projectId: project1.id,
        taskId: demoTask1.id,
        timesheetSubmissionId: prevSub.id,
        workDate: new Date('2026-12-09'),
        activityType: 'DEVELOPMENT',
        description: '[DEMO] Implemented session auth & Argon2id',
        isBillable: true,
        entryMode: WorkLogEntryMode.MANUAL,
        status: WorkLogStatus.SUBMITTED,
        totalSeconds: 28800,
      },
    });

    await prisma.approval.create({
      data: {
        entityType: ApprovalEntityType.WEEKLY_TIMESHEET,
        timesheetSubmissionId: prevSub.id,
        requesterEmployeeId: memberEmpId,
        assignedApproverId: pmEmpId,
        decision: ApprovalStatus.PENDING,
      },
    });
  }

  // 6. Attendance Demo Data (Checked-out record + 1 Incomplete flagged record)
  const attExists = await prisma.attendanceRecord.findUnique({
    where: {
      employeeId_attendanceDate: {
        employeeId: memberEmpId,
        attendanceDate: new Date('2026-12-11'),
      },
    },
  });
  if (!attExists) {
    await prisma.attendanceRecord.create({
      data: {
        employeeId: memberEmpId,
        attendanceDate: new Date('2026-12-11'),
        status: AttendanceStatus.CHECKED_OUT,
        isIncomplete: false,
        totalOfficeSeconds: 32400,
        totalBreakSeconds: 1800,
        netOfficeSeconds: 30600,
        sessions: {
          create: {
            originalCheckInAt: new Date('2026-12-11T04:00:00.000Z'),
            originalCheckOutAt: new Date('2026-12-11T13:00:00.000Z'),
            effectiveCheckInAt: new Date('2026-12-11T04:00:00.000Z'),
            effectiveCheckOutAt: new Date('2026-12-11T13:00:00.000Z'),
            breakSessions: {
              create: {
                originalStartedAt: new Date('2026-12-11T08:00:00.000Z'),
                originalEndedAt: new Date('2026-12-11T08:30:00.000Z'),
                effectiveStartedAt: new Date('2026-12-11T08:00:00.000Z'),
                effectiveEndedAt: new Date('2026-12-11T08:30:00.000Z'),
                durationSeconds: 1800,
              },
            },
          },
        },
      },
    });

    await prisma.attendanceRecord.create({
      data: {
        employeeId: internEmpId,
        attendanceDate: new Date('2026-12-11'),
        status: AttendanceStatus.INCOMPLETE,
        isIncomplete: true,
        sessions: {
          create: {
            originalCheckInAt: new Date('2026-12-11T04:30:00.000Z'),
            effectiveCheckInAt: new Date('2026-12-11T04:30:00.000Z'),
          },
        },
      },
    });
  }

  // 7. Leave & Holidays Demo Data
  const casualType = await prisma.leaveType.findUnique({ where: { code: LeaveCategory.CASUAL } });
  const existingLeaves = await prisma.leaveRequest.count({
    where: { reason: { startsWith: '[DEMO]' } },
  });
  if (casualType && existingLeaves === 0) {
    const pendingLeave = await prisma.leaveRequest.create({
      data: {
        employeeId: memberEmpId,
        leaveTypeId: casualType.id,
        startDate: new Date('2026-12-24'),
        endDate: new Date('2026-12-24'),
        durationType: LeaveDurationType.FULL_DAY,
        totalDays: 1,
        reason: '[DEMO] Family travel day',
        status: LeaveRequestStatus.PENDING,
      },
    });
    await prisma.approval.create({
      data: {
        entityType: ApprovalEntityType.LEAVE_REQUEST,
        leaveRequestId: pendingLeave.id,
        requesterEmployeeId: memberEmpId,
        assignedApproverId: hrEmpId,
        decision: ApprovalStatus.PENDING,
      },
    });

    await prisma.leaveRequest.create({
      data: {
        employeeId: internEmpId,
        leaveTypeId: casualType.id,
        startDate: new Date('2026-12-21'),
        endDate: new Date('2026-12-21'),
        durationType: LeaveDurationType.HALF_DAY_FIRST,
        totalDays: 0.5,
        reason: '[DEMO] University exam',
        status: LeaveRequestStatus.APPROVED,
      },
    });
  }

  await prisma.holiday.upsert({
    where: { holidayDate: new Date('2026-12-25') },
    update: {},
    create: {
      holidayDate: new Date('2026-12-25'),
      name: '[DEMO] Christmas Day',
      year: 2026,
    },
  });

  // 8. Finance Foundation Demo Data
  await prisma.billingConfiguration.upsert({
    where: { projectId: project1.id },
    update: {},
    create: {
      projectId: project1.id,
      billingModel: BillingModel.UNDECIDED,
      currency: 'INR',
      defaultHourlyRate: 2500,
      notes: '[DEMO] Billing model pending final commercial policy',
    },
  });

  await prisma.projectBudget.upsert({
    where: { projectId: project1.id },
    update: {},
    create: {
      projectId: project1.id,
      budgetedHours: 160,
      budgetedAmount: 400000,
      currency: 'INR',
      alertThresholdPct: 80,
    },
  });

  const existingExpenses = await prisma.expense.count({ where: { projectId: project1.id } });
  if (existingExpenses === 0) {
    await prisma.expense.create({
      data: {
        projectId: project1.id,
        incurredById: pmEmpId,
        category: 'CLOUD',
        description: '[DEMO] Staging PostgreSQL & Hosting',
        amount: 6500,
        currency: 'INR',
        expenseDate: new Date('2026-12-10'),
        isBillable: true,
        status: ExpenseStatus.APPROVED,
      },
    });
  }

  await prisma.quotation.upsert({
    where: { quotationNumber: 'DEMO-QTN-001' },
    update: {},
    create: {
      quotationNumber: 'DEMO-QTN-001',
      clientId: client.id,
      projectId: project1.id,
      title: '[DEMO] Phase 1 Portal Delivery Estimate',
      totalAmount: 400000,
      status: 'ACCEPTED',
    },
  });

  const existingInv = await prisma.invoice.findUnique({
    where: { invoiceNumber: 'DEMO-INV-001' },
  });
  if (!existingInv) {
    await prisma.invoice.create({
      data: {
        invoiceNumber: 'DEMO-INV-001',
        clientId: client.id,
        projectId: project1.id,
        issueDate: new Date('2026-12-01'),
        dueDate: new Date('2026-12-31'),
        subtotalAmount: 100000,
        taxAmount: 0,
        totalAmount: 100000,
        status: InvoiceStatus.PARTIALLY_PAID,
        payments: {
          create: {
            amount: 50000,
            paymentDate: new Date('2026-12-05'),
            paymentMethod: 'BANK_TRANSFER',
            referenceNumber: 'DEMO-TXN-5001',
            notes: '[DEMO] Initial 50% advance',
          },
        },
      },
    });
  }

  console.log('Seeded clearly identified DEV-ONLY accounts (*@icms.local) and [DEMO] data.');
}

async function main() {
  await seedSystemMetadata();
  await seedDevData();
  console.log('Prisma seed completed.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
