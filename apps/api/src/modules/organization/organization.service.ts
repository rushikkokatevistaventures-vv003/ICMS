import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContractStatus, EmploymentStatus, PERMISSIONS } from '@icms/shared';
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
      action: 'DEPARTMENT_UPDATED',
      entityType: 'Department',
      entityId: id,
      beforeState: existing,
      afterState: updated,
    });
    return updated;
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
            ? { phone: true, personalEmail: true, exitDate: true, userId: true }
            : {}),
        },
      }),
      this.prisma.employee.count({ where }),
    ]);

    return {
      data: items,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
        timestamp: new Date().toISOString(),
      },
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

    const dup = await this.prisma.employee.findFirst({
      where: { OR: [{ employeeCode }, { workEmail }] },
    });
    if (dup) {
      throw new ConflictException({
        code: 'EMPLOYEE_DUPLICATE',
        message: 'Employee code or work email already exists.',
      });
    }

    if (dto.reportingManagerId) {
      const mgr = await this.prisma.employee.findUnique({ where: { id: dto.reportingManagerId } });
      if (!mgr) throw new BadRequestException('Reporting manager does not exist.');
    }

    const created = await this.prisma.employee.create({
      data: {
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

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'EMPLOYEE_CREATED',
      entityType: 'Employee',
      entityId: created.id,
      afterState: created,
    });

    return created;
  }

  async updateEmployee(actor: AuthContext, id: string, dto: UpdateEmployeeDto) {
    const existing = await this.prisma.employee.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Employee not found.');

    if (dto.reportingManagerId === id) {
      throw new BadRequestException({
        code: 'SELF_MANAGER_FORBIDDEN',
        message: 'An employee cannot be their own reporting manager.',
      });
    }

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

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'EMPLOYEE_UPDATED',
      entityType: 'Employee',
      entityId: id,
      beforeState: existing,
      afterState: updated,
    });

    return updated;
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
