import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContractStatus, EmploymentStatus, PERMISSIONS, RoleCode } from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { validateUploadedFile } from '../storage/file-validation.util';
import { StorageService } from '../storage/storage.service';
import {
  CreateContractDto,
  CreateDepartmentDto,
  CreateDesignationDto,
  CreateEmployeeDto,
  EmployeeQueryDto,
  UpdateDepartmentDto,
  UpdateDesignationDto,
  UpdateEmployeeDto,
} from './dto/organization.dto';

export type EmployeeLinkPreviewStatus =
  | 'WILL_LINK'
  | 'NO_MATCH'
  | 'CONFLICT_ALREADY_LINKED'
  | 'CONFLICT_AMBIGUOUS'
  | 'CONFLICT_DUPLICATE_EMPLOYEE'
  | 'INVALID_EMAIL';

export type EmployeeAutoLinkOutcome =
  'LINKED' | 'NO_MATCH' | 'SKIPPED_AMBIGUOUS' | 'SKIPPED_ALREADY_LINKED';

export interface EmployeeLinkPreviewResult {
  normalizedEmail: string | null;
  status: EmployeeLinkPreviewStatus;
  matchedEmail: string | null;
  existingEmployeeCode: string | null;
  message: string;
}

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Injectable()
export class OrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  private hasPermission(auth: AuthContext, key: string): boolean {
    return auth.permissions.includes(key as never);
  }

  private assertEmployeePrivateAccess(
    auth: AuthContext,
    targetEmployeeId: string,
    permissionKey: string,
  ): void {
    const isSelf = auth.employeeId === targetEmployeeId;
    if (!isSelf && !this.hasPermission(auth, permissionKey)) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_PRIVACY_DENIED',
        message: 'You are not authorized to access private records for this employee.',
      });
    }
  }

  // -------------------------------------------------------------------------
  // Departments & Designations
  // -------------------------------------------------------------------------

  listDepartments() {
    return this.prisma.department.findMany({
      orderBy: { name: 'asc' },
      include: {
        headEmployee: { select: { id: true, employeeCode: true, fullName: true } },
        _count: { select: { employees: true } },
      },
    });
  }

  async createDepartment(actor: AuthContext, dto: CreateDepartmentDto) {
    const code = dto.code.trim().toUpperCase();
    const existing = await this.prisma.department.findFirst({
      where: { OR: [{ code }, { name: dto.name.trim() }] },
    });
    if (existing) {
      throw new ConflictException('Department code or name already exists.');
    }

    const dept = await this.prisma.department.create({
      data: {
        code,
        name: dto.name.trim(),
        headEmployeeId: dto.headEmployeeId ?? null,
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'DEPARTMENT_CREATED',
      entityType: 'Department',
      entityId: dept.id,
      afterState: dept,
    });
    return dept;
  }

  async updateDepartment(actor: AuthContext, id: string, dto: UpdateDepartmentDto) {
    const existing = await this.prisma.department.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Department not found.');

    if (dto.name !== undefined) {
      const trimmedName = dto.name.trim();
      const dup = await this.prisma.department.findFirst({
        where: { id: { not: id }, name: { equals: trimmedName, mode: 'insensitive' } },
      });
      if (dup) {
        throw new ConflictException('Another department with this name already exists.');
      }
    }

    const wasActive = existing.isActive;
    const updated = await this.prisma.department.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.headEmployeeId !== undefined ? { headEmployeeId: dto.headEmployeeId } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: dto.isActive === false && wasActive ? 'DEPARTMENT_DEACTIVATED' : 'DEPARTMENT_UPDATED',
      entityType: 'Department',
      entityId: id,
      beforeState: existing,
      afterState: updated,
    });
    return updated;
  }

  async deleteDepartment(actor: AuthContext, id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.department.findUnique({
          where: { id },
          include: { _count: { select: { employees: true } } },
        });
        if (!existing) throw new NotFoundException('Department not found.');

        const activeEmployees = await tx.employee.count({
          where: {
            departmentId: id,
            employmentStatus: { notIn: [EmploymentStatus.INACTIVE, EmploymentStatus.TERMINATED] },
          },
        });
        if (activeEmployees > 0) {
          throw new ConflictException({
            code: 'DEPARTMENT_HAS_ACTIVE_EMPLOYEES',
            message:
              'Cannot delete a department containing active employees. Reassign them or deactivate the department instead.',
          });
        }
        if (existing._count.employees > 0) {
          throw new ConflictException({
            code: 'DEPARTMENT_HAS_HISTORY',
            message:
              'Department has historical employee assignments and cannot be permanently deleted. Deactivate the department instead.',
          });
        }

        await tx.department.delete({ where: { id } });

        const audit = new AuditService(tx as unknown as PrismaService);
        await audit.log({
          actorUserId: actor.userId,
          action: 'DEPARTMENT_DELETED',
          entityType: 'Department',
          entityId: null,
          beforeState: { id, code: existing.code, name: existing.name },
        });

        return { deleted: true, id };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  listDesignations() {
    return this.prisma.designation.findMany({
      orderBy: [{ level: 'asc' }, { title: 'asc' }],
    });
  }

  async createDesignation(actor: AuthContext, dto: CreateDesignationDto) {
    const existing = await this.prisma.designation.findUnique({
      where: { title: dto.title.trim() },
    });
    if (existing) throw new ConflictException('Designation already exists.');

    const created = await this.prisma.designation.create({
      data: { title: dto.title.trim(), level: dto.level ?? null },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'DESIGNATION_CREATED',
      entityType: 'Designation',
      entityId: created.id,
      afterState: created,
    });
    return created;
  }

  async updateDesignation(actor: AuthContext, id: string, dto: UpdateDesignationDto) {
    const existing = await this.prisma.designation.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Designation not found.');

    return this.prisma.designation.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.level !== undefined ? { level: dto.level } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  // -------------------------------------------------------------------------
  // Employees
  // -------------------------------------------------------------------------

  async listEmployees(auth: AuthContext, query: EmployeeQueryDto) {
    const canSeePrivate = this.hasPermission(auth, PERMISSIONS.EMPLOYEES_READ_PRIVATE);
    const where: Prisma.EmployeeWhereInput = {
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.employmentType ? { employmentType: query.employmentType } : {}),
      ...(query.employmentStatus ? { employmentStatus: query.employmentStatus } : {}),
      ...(query.search
        ? {
            OR: [
              { fullName: { contains: query.search, mode: 'insensitive' } },
              { employeeCode: { contains: query.search, mode: 'insensitive' } },
              { workEmail: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.employee.findMany({
        where,
        orderBy: { employeeCode: 'asc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          userId: true,
          employeeCode: true,
          fullName: true,
          workEmail: true,
          employmentType: true,
          employmentStatus: true,
          joiningDate: true,
          department: { select: { id: true, code: true, name: true } },
          designation: { select: { id: true, title: true } },
          reportingManager: { select: { id: true, employeeCode: true, fullName: true } },
          ...(canSeePrivate
            ? {
                phone: true,
                personalEmail: true,
                exitDate: true,
                user: { select: { email: true } },
              }
            : {}),
        },
      }),
      this.prisma.employee.count({ where }),
    ]);

    const data = items.map((item) => {
      const { userId, user, ...rest } = item as typeof item & {
        userId?: string | null;
        user?: { email: string } | null;
      };
      return {
        ...rest,
        hasLinkedUser: Boolean(userId),
        ...(canSeePrivate
          ? {
              userId: userId ?? null,
              linkedUserEmail: user?.email ?? null,
            }
          : {}),
      };
    });

    return {
      data,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
        timestamp: new Date().toISOString(),
      },
    };
  }

  async previewUserLinkByWorkEmail(workEmailRaw: string): Promise<EmployeeLinkPreviewResult> {
    const normalizedEmail = workEmailRaw.trim().toLowerCase();
    if (!normalizedEmail || !SIMPLE_EMAIL_REGEX.test(normalizedEmail)) {
      return {
        normalizedEmail: null,
        status: 'INVALID_EMAIL',
        matchedEmail: null,
        existingEmployeeCode: null,
        message: 'Enter a valid work email address to check account linking.',
      };
    }

    const existingEmployees = await this.prisma.employee.findMany({
      where: { workEmail: { equals: normalizedEmail, mode: 'insensitive' } },
      select: { id: true, employeeCode: true },
    });
    if (existingEmployees.length > 0) {
      return {
        normalizedEmail,
        status: 'CONFLICT_DUPLICATE_EMPLOYEE',
        matchedEmail: null,
        existingEmployeeCode: existingEmployees[0]?.employeeCode ?? null,
        message: `Work email is already assigned to employee ${existingEmployees[0]?.employeeCode ?? ''}.`,
      };
    }

    const matchingUsers = await this.prisma.user.findMany({
      where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
      select: {
        id: true,
        email: true,
        employee: { select: { id: true, employeeCode: true } },
      },
    });

    if (matchingUsers.length === 0) {
      return {
        normalizedEmail,
        status: 'NO_MATCH',
        matchedEmail: null,
        existingEmployeeCode: null,
        message:
          'No matching User Account found. The employee will remain unlinked until an account with this email is provisioned.',
      };
    }

    if (matchingUsers.length > 1) {
      return {
        normalizedEmail,
        status: 'CONFLICT_AMBIGUOUS',
        matchedEmail: null,
        existingEmployeeCode: null,
        message:
          'Multiple User Accounts match this email case-insensitively. Automatic linking will be skipped due to ambiguity.',
      };
    }

    const candidate = matchingUsers[0]!;
    if (candidate.employee) {
      return {
        normalizedEmail,
        status: 'CONFLICT_ALREADY_LINKED',
        matchedEmail: candidate.email,
        existingEmployeeCode: candidate.employee.employeeCode,
        message: `Matching User Account (${candidate.email}) is already linked to ${candidate.employee.employeeCode}; it will not be overwritten or linked to multiple employees.`,
      };
    }

    return {
      normalizedEmail,
      status: 'WILL_LINK',
      matchedEmail: candidate.email,
      existingEmployeeCode: null,
      message: `Matching User Account (${candidate.email}) found — it will be linked automatically when saved.`,
    };
  }

  async getEmployeeById(auth: AuthContext, id: string) {
    const canReadDirectory =
      auth.employeeId === id ||
      this.hasPermission(auth, PERMISSIONS.EMPLOYEES_READ_DIRECTORY) ||
      this.hasPermission(auth, PERMISSIONS.EMPLOYEES_READ_PRIVATE);
    if (!canReadDirectory) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_PRIVACY_DENIED',
        message: 'You are not authorized to view this employee profile.',
      });
    }

    const canSeePrivate =
      auth.employeeId === id || this.hasPermission(auth, PERMISSIONS.EMPLOYEES_READ_PRIVATE);

    const employee = await this.prisma.employee.findUnique({
      where: { id },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        workEmail: true,
        employmentType: true,
        employmentStatus: true,
        joiningDate: true,
        department: { select: { id: true, code: true, name: true } },
        designation: { select: { id: true, title: true } },
        reportingManager: { select: { id: true, employeeCode: true, fullName: true } },
        createdAt: true,
        ...(canSeePrivate
          ? {
              userId: true,
              personalEmail: true,
              phone: true,
              exitDate: true,
              updatedAt: true,
            }
          : {}),
      },
    });

    if (!employee) throw new NotFoundException('Employee not found.');
    return employee;
  }

  async createEmployee(actor: AuthContext, dto: CreateEmployeeDto) {
    const workEmail = dto.workEmail.trim().toLowerCase();
    const employeeCode = dto.employeeCode.trim().toUpperCase();

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const dup = await tx.employee.findFirst({
            where: {
              OR: [{ employeeCode }, { workEmail: { equals: workEmail, mode: 'insensitive' } }],
            },
          });
          if (dup) {
            throw new ConflictException({
              code: 'EMPLOYEE_DUPLICATE',
              message: 'Employee code or work email already exists.',
            });
          }

          if (dto.reportingManagerId) {
            const mgr = await tx.employee.findUnique({ where: { id: dto.reportingManagerId } });
            if (!mgr) throw new BadRequestException('Reporting manager does not exist.');
          }

          const matchingUsers = await tx.user.findMany({
            where: { email: { equals: workEmail, mode: 'insensitive' } },
            select: {
              id: true,
              email: true,
              employee: { select: { id: true, employeeCode: true } },
              userRoles: { select: { role: { select: { code: true } } } },
            },
          });

          let linkedUserId: string | null = null;
          let linkOutcome: EmployeeAutoLinkOutcome = 'NO_MATCH';
          let matchedUser: (typeof matchingUsers)[number] | null = null;

          if (matchingUsers.length === 1) {
            const candidate = matchingUsers[0]!;
            if (candidate.employee === null) {
              linkedUserId = candidate.id;
              linkOutcome = 'LINKED';
              matchedUser = candidate;
            } else {
              linkOutcome = 'SKIPPED_ALREADY_LINKED';
            }
          } else if (matchingUsers.length > 1) {
            linkOutcome = 'SKIPPED_AMBIGUOUS';
          }

          const created = await tx.employee.create({
            data: {
              userId: linkedUserId,
              employeeCode,
              fullName: dto.fullName.trim(),
              workEmail,
              personalEmail: dto.personalEmail?.trim().toLowerCase() ?? null,
              phone: dto.phone?.trim() ?? null,
              departmentId: dto.departmentId ?? null,
              designationId: dto.designationId ?? null,
              reportingManagerId: dto.reportingManagerId ?? null,
              joiningDate: new Date(dto.joiningDate),
              employmentType: dto.employmentType,
              employmentStatus: dto.employmentStatus ?? EmploymentStatus.ACTIVE,
            },
          });

          const audit = new AuditService(tx as unknown as PrismaService);
          await audit.log({
            actorUserId: actor.userId,
            action: 'EMPLOYEE_CREATED',
            entityType: 'Employee',
            entityId: created.id,
            afterState: created,
          });

          if (linkedUserId && matchedUser) {
            await audit.log({
              actorUserId: actor.userId,
              action: 'EMPLOYEE_USER_LINKED',
              entityType: 'Employee',
              entityId: created.id,
              beforeState: {
                employeeId: created.id,
                employeeCode: created.employeeCode,
                workEmail: created.workEmail,
                userId: null,
              },
              afterState: {
                employeeId: created.id,
                employeeCode: created.employeeCode,
                workEmail: created.workEmail,
                userId: linkedUserId,
                userEmail: matchedUser.email,
                userRoles: matchedUser.userRoles.map((ur) => ur.role.code),
                source: 'AUTO_LINK_ON_EMPLOYEE_CREATE',
              },
            });
          }

          return {
            ...created,
            hasLinkedUser: Boolean(created.userId),
            linkOutcome,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({
          code: 'EMPLOYEE_LINK_OR_DUPLICATE_CONFLICT',
          message:
            'Concurrent modification or duplicate Employee ID / work email / User link detected.',
        });
      }
      throw err;
    }
  }

  async updateEmployee(actor: AuthContext, id: string, dto: UpdateEmployeeDto) {
    const existing = await this.prisma.employee.findUnique({
      where: { id },
      include: {
        user: {
          include: {
            userRoles: { include: { role: { select: { code: true } } } },
          },
        },
      },
    });
    if (!existing) throw new NotFoundException('Employee not found.');

    const linkedRoles = existing.user?.userRoles.map((ur) => ur.role.code) ?? [];
    if (linkedRoles.includes(RoleCode.SUPER_ADMIN) && !actor.roles.includes(RoleCode.SUPER_ADMIN)) {
      throw new ForbiddenException({
        code: 'SUPER_ADMIN_PROTECTED',
        message: 'HR Admins cannot modify or deactivate a Super Admin employee profile.',
      });
    }

    if (dto.reportingManagerId === id) {
      throw new BadRequestException({
        code: 'SELF_MANAGER_FORBIDDEN',
        message: 'An employee cannot be their own reporting manager.',
      });
    }

    const prevStatus = existing.employmentStatus;
    const updated = await this.prisma.employee.update({
      where: { id },
      data: {
        ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
        ...(dto.personalEmail !== undefined
          ? { personalEmail: dto.personalEmail ? dto.personalEmail.trim().toLowerCase() : null }
          : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
        ...(dto.designationId !== undefined ? { designationId: dto.designationId } : {}),
        ...(dto.reportingManagerId !== undefined
          ? { reportingManagerId: dto.reportingManagerId }
          : {}),
        ...(dto.exitDate !== undefined
          ? { exitDate: dto.exitDate ? new Date(dto.exitDate) : null }
          : {}),
        ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
        ...(dto.employmentStatus !== undefined ? { employmentStatus: dto.employmentStatus } : {}),
      },
    });

    const deactivated =
      dto.employmentStatus !== undefined &&
      dto.employmentStatus !== prevStatus &&
      (dto.employmentStatus === EmploymentStatus.INACTIVE ||
        dto.employmentStatus === EmploymentStatus.TERMINATED);

    await this.audit.log({
      actorUserId: actor.userId,
      action: deactivated ? 'EMPLOYEE_DEACTIVATED' : 'EMPLOYEE_UPDATED',
      entityType: 'Employee',
      entityId: id,
      beforeState: {
        fullName: existing.fullName,
        departmentId: existing.departmentId,
        designationId: existing.designationId,
        employmentType: existing.employmentType,
        employmentStatus: existing.employmentStatus,
      },
      afterState: updated,
    });

    return updated;
  }

  async deleteEmployee(actor: AuthContext, id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.employee.findUnique({
          where: { id },
          include: {
            user: {
              include: {
                userRoles: { include: { role: { select: { code: true } } } },
              },
            },
            _count: {
              select: {
                headedDepts: true,
                subordinates: true,
                contracts: true,
                documents: true,
                ownedClients: true,
                ownedLeads: true,
                recordedInteractions: true,
                managedProjects: true,
                projectMemberships: true,
                uploadedProjectDocs: true,
                createdTasks: true,
                taskAssignments: true,
                assignedTasksByMe: true,
                taskComments: true,
                taskAttachments: true,
                taskStatusChanges: true,
                timesheetSubmissions: true,
                workLogs: true,
                timeSessions: true,
                attendanceRecords: true,
                leaveRequests: true,
                correctionsSubject: true,
                correctionsRequested: true,
                approvalsRequested: true,
                approvalsAssigned: true,
                approvalsDecided: true,
                incurredExpenses: true,
              },
            },
          },
        });
        if (!existing) throw new NotFoundException('Employee not found.');

        const linkedRoles = existing.user?.userRoles.map((ur) => ur.role.code) ?? [];
        if (
          linkedRoles.includes(RoleCode.SUPER_ADMIN) &&
          !actor.roles.includes(RoleCode.SUPER_ADMIN)
        ) {
          throw new ForbiddenException({
            code: 'SUPER_ADMIN_PROTECTED',
            message: 'HR Admins cannot delete a Super Admin employee profile.',
          });
        }

        if (existing.userId !== null) {
          throw new ConflictException({
            code: 'EMPLOYEE_LINKED_TO_USER',
            message:
              'Cannot permanently delete an employee linked to a User Account. Deactivate the employee instead.',
          });
        }

        const totalRefs = Object.values(existing._count).reduce((sum, count) => sum + count, 0);
        if (totalRefs > 0) {
          throw new ConflictException({
            code: 'EMPLOYEE_HAS_HISTORY',
            message:
              'Employee has historical attendance, timesheet, leave, project, client, approval, or document references and cannot be permanently deleted. Deactivate the employee instead.',
          });
        }

        await tx.employee.delete({ where: { id } });

        const audit = new AuditService(tx as unknown as PrismaService);
        await audit.log({
          actorUserId: actor.userId,
          action: 'EMPLOYEE_DELETED',
          entityType: 'Employee',
          entityId: null,
          beforeState: {
            id: existing.id,
            employeeCode: existing.employeeCode,
            fullName: existing.fullName,
            workEmail: existing.workEmail,
          },
        });

        return { deleted: true, id };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  // -------------------------------------------------------------------------
  // Contracts
  // -------------------------------------------------------------------------

  async listContracts(auth: AuthContext, employeeId: string) {
    this.assertEmployeePrivateAccess(auth, employeeId, PERMISSIONS.CONTRACTS_READ);

    const canSeeComp =
      auth.employeeId === employeeId ||
      this.hasPermission(auth, PERMISSIONS.CONTRACTS_READ_COMPENSATION);

    return this.prisma.employmentContract.findMany({
      where: { employeeId },
      orderBy: { startDate: 'desc' },
      select: {
        id: true,
        employeeId: true,
        contractType: true,
        title: true,
        startDate: true,
        endDate: true,
        termsSummary: true,
        status: true,
        createdAt: true,
        ...(canSeeComp
          ? {
              compensationAmount: true,
              compensationCurrency: true,
              compensationCycle: true,
            }
          : {}),
      },
    });
  }

  async createContract(actor: AuthContext, employeeId: string, dto: CreateContractDto) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found.');

    const created = await this.prisma.$transaction(async (tx) => {
      if (dto.supersedeActive !== false) {
        await tx.employmentContract.updateMany({
          where: { employeeId, status: ContractStatus.ACTIVE },
          data: { status: ContractStatus.SUPERSEDED },
        });
      }

      return tx.employmentContract.create({
        data: {
          employeeId,
          contractType: dto.contractType,
          title: dto.title.trim(),
          startDate: new Date(dto.startDate),
          endDate: dto.endDate ? new Date(dto.endDate) : null,
          termsSummary: dto.termsSummary ?? null,
          compensationAmount: dto.compensationAmount ?? null,
          compensationCurrency: (dto.compensationCurrency ?? 'INR').toUpperCase(),
          compensationCycle: dto.compensationCycle ?? null,
          status: dto.status ?? ContractStatus.ACTIVE,
        },
      });
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'EMPLOYEE_CONTRACT_CREATED',
      entityType: 'EmploymentContract',
      entityId: created.id,
      afterState: { employeeId, title: created.title, status: created.status },
    });

    return created;
  }

  // -------------------------------------------------------------------------
  // Documents
  // -------------------------------------------------------------------------

  async listDocuments(auth: AuthContext, employeeId: string) {
    this.assertEmployeePrivateAccess(auth, employeeId, PERMISSIONS.EMPLOYEE_DOCS_READ);
    const docs = await this.prisma.employeeDocument.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        employeeId: true,
        category: true,
        fileName: true,
        mimeType: true,
        sizeBytes: true,
        createdAt: true,
      },
    });
    return docs.map((d) => ({ ...d, sizeBytes: Number(d.sizeBytes) }));
  }

  async uploadDocument(
    actor: AuthContext,
    employeeId: string,
    category: string,
    file: { buffer: Buffer; originalname: string; size: number } | undefined,
  ) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found.');

    const maxBytes = this.config.get<number>('MAX_UPLOAD_BYTES', 10485760);
    const validated = validateUploadedFile(file, maxBytes);
    const storageKey = await this.storage.putObject(file!.buffer, validated.extension, {
      prefix: `employees/${employeeId}`,
      contentType: validated.verifiedMimeType,
    });

    const doc = await this.prisma.employeeDocument.create({
      data: {
        employeeId,
        category: category.trim().toUpperCase(),
        fileName: validated.safeName,
        mimeType: validated.verifiedMimeType,
        sizeBytes: BigInt(validated.sizeBytes),
        storageKey,
        uploadedById: actor.userId,
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'EMPLOYEE_DOCUMENT_UPLOADED',
      entityType: 'EmployeeDocument',
      entityId: doc.id,
      afterState: { employeeId, category: doc.category, fileName: doc.fileName },
    });

    return {
      id: doc.id,
      employeeId: doc.employeeId,
      category: doc.category,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: Number(doc.sizeBytes),
      createdAt: doc.createdAt,
    };
  }

  async getDocumentForDownload(auth: AuthContext, employeeId: string, docId: string) {
    this.assertEmployeePrivateAccess(auth, employeeId, PERMISSIONS.EMPLOYEE_DOCS_READ);

    const doc = await this.prisma.employeeDocument.findFirst({
      where: { id: docId, employeeId },
    });
    if (!doc) throw new NotFoundException('Document not found.');

    const buffer = await this.storage.getObject(doc.storageKey);
    return {
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      buffer,
    };
  }

  async deleteDocument(actor: AuthContext, employeeId: string, docId: string) {
    const doc = await this.prisma.employeeDocument.findFirst({
      where: { id: docId, employeeId },
    });
    if (!doc) throw new NotFoundException('Document not found.');

    await this.prisma.employeeDocument.delete({ where: { id: doc.id } });
    await this.storage.deleteObject(doc.storageKey);

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'EMPLOYEE_DOCUMENT_DELETED',
      entityType: 'EmployeeDocument',
      entityId: doc.id,
      beforeState: { employeeId, category: doc.category, fileName: doc.fileName },
    });

    return { deleted: true, id: doc.id };
  }
}
