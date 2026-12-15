import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeliverableStatus,
  MilestoneStatus,
  PERMISSIONS,
  ProjectStatus,
  RoleCode,
  toIstDateString,
} from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { validateUploadedFile } from '../storage/file-validation.util';
import { StorageService } from '../storage/storage.service';
import {
  AddProjectMemberDto,
  CreateDeliverableDto,
  CreateMilestoneDto,
  CreateProjectDocumentDto,
  CreateProjectDto,
  ProjectQueryDto,
  UpdateDeliverableDto,
  UpdateMilestoneDto,
  UpdateProjectDto,
} from './dto/projects.dto';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  private hasPermission(auth: AuthContext, key: string): boolean {
    return auth.permissions.includes(key as never);
  }

  /**
   * Verifies read access: org-wide readers (`projects:read_all`), the project's PM,
   * or an active ProjectMember. Reusable by Tasks & Timesheets modules.
   */
  async assertProjectReadAccess(auth: AuthContext, projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        members: {
          where: { isActive: true },
          select: { employeeId: true },
        },
      },
    });
    if (!project) throw new NotFoundException('Project not found.');

    if (this.hasPermission(auth, PERMISSIONS.PROJECTS_READ_ALL)) {
      return project;
    }

    const isPm = Boolean(auth.employeeId && project.projectManagerId === auth.employeeId);
    const isMember = Boolean(
      auth.employeeId && project.members.some((m) => m.employeeId === auth.employeeId),
    );

    if (!isPm && !isMember) {
      throw new ForbiddenException({
        code: 'PROJECT_ACCESS_DENIED',
        message: 'You are not assigned to this project.',
      });
    }

    return project;
  }

  async assertProjectManageAccess(auth: AuthContext, projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException('Project not found.');

    const isSuperAdmin = auth.roles.includes(RoleCode.SUPER_ADMIN);
    const isAssignedPm = Boolean(auth.employeeId && project.projectManagerId === auth.employeeId);

    if (!isSuperAdmin && !isAssignedPm) {
      throw new ForbiddenException({
        code: 'PROJECT_MANAGE_DENIED',
        message: 'Only the assigned Project Manager or Super Admin can modify this project.',
      });
    }
    return project;
  }

  async listProjects(auth: AuthContext, query: ProjectQueryDto) {
    const canReadAll =
      query.scope !== 'mine' && this.hasPermission(auth, PERMISSIONS.PROJECTS_READ_ALL);

    const scopeFilter: Prisma.ProjectWhereInput = canReadAll
      ? {}
      : auth.employeeId
        ? {
            OR: [
              { projectManagerId: auth.employeeId },
              { members: { some: { employeeId: auth.employeeId, isActive: true } } },
            ],
          }
        : { id: '00000000-0000-0000-0000-000000000000' };

    const where: Prisma.ProjectWhereInput = {
      ...scopeFilter,
      ...(query.status ? { status: query.status } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { projectCode: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [projects, total] = await this.prisma.$transaction([
      this.prisma.project.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          client: { select: { id: true, clientCode: true, name: true } },
          projectManager: { select: { id: true, employeeCode: true, fullName: true } },
          _count: {
            select: {
              members: { where: { isActive: true } },
              tasks: true,
              milestones: true,
            },
          },
        },
      }),
      this.prisma.project.count({ where }),
    ]);

    const projectIds = projects.map((p) => p.id);
    const hoursGrouped =
      projectIds.length > 0
        ? await this.prisma.workLog.groupBy({
            by: ['projectId'],
            where: { projectId: { in: projectIds } },
            _sum: { totalSeconds: true },
          })
        : [];
    const secondsByProject = new Map(
      hoursGrouped.map((g) => [g.projectId, g._sum.totalSeconds ?? 0]),
    );

    const data = projects.map((p) => {
      const actualSeconds = secondsByProject.get(p.id) ?? 0;
      return {
        ...p,
        actualSeconds,
        actualHours: Number((actualSeconds / 3600).toFixed(2)),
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

  async createProject(actor: AuthContext, dto: CreateProjectDto) {
    const projectCode = dto.projectCode.trim().toUpperCase();
    const dup = await this.prisma.project.findUnique({ where: { projectCode } });
    if (dup) {
      throw new ConflictException({
        code: 'PROJECT_CODE_EXISTS',
        message: 'Project code already exists.',
      });
    }

    if (dto.clientId) {
      const client = await this.prisma.client.findUnique({ where: { id: dto.clientId } });
      if (!client) throw new NotFoundException('Linked client not found.');
    }

    const pm = await this.prisma.employee.findUnique({ where: { id: dto.projectManagerId } });
    if (!pm) throw new NotFoundException('Assigned Project Manager employee not found.');

    const created = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.create({
        data: {
          projectCode,
          name: dto.name.trim(),
          description: dto.description ?? null,
          clientId: dto.clientId ?? null,
          projectManagerId: dto.projectManagerId,
          status: dto.status ?? ProjectStatus.PLANNED,
          startDate: dto.startDate ? new Date(dto.startDate) : null,
          deadline: dto.deadline ? new Date(dto.deadline) : null,
          estimatedHours: dto.estimatedHours ?? null,
          isBillableDefault: dto.isBillableDefault ?? true,
        },
      });

      await tx.projectMember.create({
        data: {
          projectId: project.id,
          employeeId: dto.projectManagerId,
          projectRole: 'LEAD',
          assignedAt: new Date(toIstDateString(new Date())),
          isActive: true,
        },
      });

      return project;
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'PROJECT_CREATED',
      entityType: 'Project',
      entityId: created.id,
      afterState: { projectCode: created.projectCode, name: created.name },
    });

    return created;
  }

  async getProjectById(auth: AuthContext, id: string) {
    await this.assertProjectReadAccess(auth, id);

    const [project, workLogAgg] = await Promise.all([
      this.prisma.project.findUnique({
        where: { id },
        include: {
          client: { select: { id: true, clientCode: true, name: true, status: true } },
          projectManager: { select: { id: true, employeeCode: true, fullName: true } },
          members: {
            where: { isActive: true },
            include: {
              employee: {
                select: { id: true, employeeCode: true, fullName: true, workEmail: true },
              },
            },
            orderBy: { assignedAt: 'asc' },
          },
          milestones: { orderBy: [{ sortOrder: 'asc' }, { dueDate: 'asc' }] },
          deliverables: {
            include: { milestone: { select: { id: true, title: true } } },
            orderBy: { dueDate: 'asc' },
          },
          documents: {
            include: { uploadedBy: { select: { id: true, fullName: true } } },
            orderBy: { createdAt: 'desc' },
          },
        },
      }),
      this.prisma.workLog.aggregate({
        where: { projectId: id },
        _sum: { totalSeconds: true },
      }),
    ]);

    if (!project) throw new NotFoundException('Project not found.');

    const actualSeconds = workLogAgg._sum.totalSeconds ?? 0;
    return {
      ...project,
      documents: project.documents.map((d) => ({
        ...d,
        sizeBytes: d.sizeBytes !== null ? Number(d.sizeBytes) : null,
      })),
      actualSeconds,
      actualHours: Number((actualSeconds / 3600).toFixed(2)),
    };
  }

  async updateProject(actor: AuthContext, id: string, dto: UpdateProjectDto) {
    const existing = await this.assertProjectManageAccess(actor, id);

    if (dto.projectManagerId) {
      const pm = await this.prisma.employee.findUnique({ where: { id: dto.projectManagerId } });
      if (!pm) throw new NotFoundException('Assigned Project Manager not found.');
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.clientId !== undefined ? { clientId: dto.clientId } : {}),
        ...(dto.projectManagerId !== undefined ? { projectManagerId: dto.projectManagerId } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.startDate !== undefined
          ? { startDate: dto.startDate ? new Date(dto.startDate) : null }
          : {}),
        ...(dto.deadline !== undefined
          ? { deadline: dto.deadline ? new Date(dto.deadline) : null }
          : {}),
        ...(dto.estimatedHours !== undefined ? { estimatedHours: dto.estimatedHours } : {}),
        ...(dto.isBillableDefault !== undefined
          ? { isBillableDefault: dto.isBillableDefault }
          : {}),
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'PROJECT_UPDATED',
      entityType: 'Project',
      entityId: id,
      beforeState: { status: existing.status },
      afterState: { status: updated.status },
    });

    return updated;
  }

  // -------------------------------------------------------------------------
  // Members
  // -------------------------------------------------------------------------

  async listMembers(auth: AuthContext, projectId: string) {
    await this.assertProjectReadAccess(auth, projectId);
    return this.prisma.projectMember.findMany({
      where: { projectId },
      orderBy: [{ isActive: 'desc' }, { assignedAt: 'asc' }],
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            workEmail: true,
            employmentType: true,
          },
        },
      },
    });
  }

  async addMember(actor: AuthContext, projectId: string, dto: AddProjectMemberDto) {
    await this.assertProjectManageAccess(actor, projectId);

    const employee = await this.prisma.employee.findUnique({ where: { id: dto.employeeId } });
    if (!employee) throw new NotFoundException('Employee not found.');

    const active = await this.prisma.projectMember.findFirst({
      where: { projectId, employeeId: dto.employeeId, isActive: true },
    });
    if (active) {
      throw new ConflictException('Employee is already an active member of this project.');
    }

    const member = await this.prisma.projectMember.create({
      data: {
        projectId,
        employeeId: dto.employeeId,
        projectRole: dto.projectRole?.trim().toUpperCase() ?? 'MEMBER',
        allocationPercent: dto.allocationPercent ?? null,
        assignedAt: new Date(toIstDateString(new Date())),
        isActive: true,
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'PROJECT_MEMBER_ADDED',
      entityType: 'ProjectMember',
      entityId: member.id,
      afterState: { projectId, employeeId: dto.employeeId, projectRole: member.projectRole },
    });

    return member;
  }

  async removeMember(actor: AuthContext, projectId: string, memberId: string) {
    const project = await this.assertProjectManageAccess(actor, projectId);
    const member = await this.prisma.projectMember.findFirst({
      where: { id: memberId, projectId, isActive: true },
    });
    if (!member) throw new NotFoundException('Active project membership not found.');

    if (member.employeeId === project.projectManagerId) {
      throw new BadRequestException(
        'Cannot remove the assigned Project Manager. Reassign the Project Manager first.',
      );
    }

    const updated = await this.prisma.projectMember.update({
      where: { id: memberId },
      data: {
        isActive: false,
        removedAt: new Date(toIstDateString(new Date())),
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'PROJECT_MEMBER_REMOVED',
      entityType: 'ProjectMember',
      entityId: memberId,
      afterState: { projectId, employeeId: member.employeeId, removedAt: updated.removedAt },
    });

    return updated;
  }

  // -------------------------------------------------------------------------
  // Milestones & Deliverables
  // -------------------------------------------------------------------------

  async listMilestones(auth: AuthContext, projectId: string) {
    await this.assertProjectReadAccess(auth, projectId);
    return this.prisma.milestone.findMany({
      where: { projectId },
      orderBy: [{ sortOrder: 'asc' }, { dueDate: 'asc' }],
    });
  }

  async createMilestone(actor: AuthContext, projectId: string, dto: CreateMilestoneDto) {
    await this.assertProjectManageAccess(actor, projectId);
    const status = dto.status ?? MilestoneStatus.PLANNED;
    return this.prisma.milestone.create({
      data: {
        projectId,
        title: dto.title.trim(),
        description: dto.description ?? null,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        status,
        completedAt: status === MilestoneStatus.COMPLETED ? new Date() : null,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
  }

  async updateMilestone(
    actor: AuthContext,
    projectId: string,
    milestoneId: string,
    dto: UpdateMilestoneDto,
  ) {
    await this.assertProjectManageAccess(actor, projectId);
    const existing = await this.prisma.milestone.findFirst({
      where: { id: milestoneId, projectId },
    });
    if (!existing) throw new NotFoundException('Milestone not found.');

    return this.prisma.milestone.update({
      where: { id: milestoneId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.dueDate !== undefined
          ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null }
          : {}),
        ...(dto.status !== undefined
          ? {
              status: dto.status,
              completedAt: dto.status === MilestoneStatus.COMPLETED ? new Date() : null,
            }
          : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
  }

  async listDeliverables(auth: AuthContext, projectId: string) {
    await this.assertProjectReadAccess(auth, projectId);
    return this.prisma.deliverable.findMany({
      where: { projectId },
      include: { milestone: { select: { id: true, title: true } } },
      orderBy: { dueDate: 'asc' },
    });
  }

  async createDeliverable(actor: AuthContext, projectId: string, dto: CreateDeliverableDto) {
    await this.assertProjectManageAccess(actor, projectId);

    if (dto.milestoneId) {
      const ms = await this.prisma.milestone.findFirst({
        where: { id: dto.milestoneId, projectId },
      });
      if (!ms) throw new BadRequestException('Milestone does not belong to this project.');
    }

    return this.prisma.deliverable.create({
      data: {
        projectId,
        milestoneId: dto.milestoneId ?? null,
        title: dto.title.trim(),
        description: dto.description ?? null,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
      },
    });
  }

  async updateDeliverable(
    actor: AuthContext,
    projectId: string,
    deliverableId: string,
    dto: UpdateDeliverableDto,
  ) {
    await this.assertProjectManageAccess(actor, projectId);
    const existing = await this.prisma.deliverable.findFirst({
      where: { id: deliverableId, projectId },
    });
    if (!existing) throw new NotFoundException('Deliverable not found.');

    return this.prisma.deliverable.update({
      where: { id: deliverableId },
      data: {
        ...(dto.milestoneId !== undefined ? { milestoneId: dto.milestoneId } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.dueDate !== undefined
          ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null }
          : {}),
        ...(dto.status !== undefined
          ? {
              status: dto.status,
              acceptedAt: dto.status === DeliverableStatus.ACCEPTED ? new Date() : null,
            }
          : {}),
      },
    });
  }

  // -------------------------------------------------------------------------
  // Project Documentation
  // -------------------------------------------------------------------------

  async listDocuments(auth: AuthContext, projectId: string) {
    await this.assertProjectReadAccess(auth, projectId);
    const docs = await this.prisma.projectDocument.findMany({
      where: { projectId },
      include: { uploadedBy: { select: { id: true, fullName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return docs.map((d) => ({
      ...d,
      sizeBytes: d.sizeBytes !== null ? Number(d.sizeBytes) : null,
    }));
  }

  async addDocument(
    actor: AuthContext,
    projectId: string,
    dto: CreateProjectDocumentDto,
    file?: { buffer: Buffer; originalname: string; size: number },
  ) {
    await this.assertProjectManageAccess(actor, projectId);
    if (!actor.employeeId) {
      throw new BadRequestException('Linked employee record required to upload project docs.');
    }
    if (!file && !dto.externalUrl) {
      throw new BadRequestException('Provide either a file upload or an externalUrl.');
    }

    let storageKey: string | null = null;
    let mimeType: string | null = null;
    let sizeBytes: bigint | null = null;

    if (file) {
      const maxBytes = this.config.get<number>('MAX_UPLOAD_BYTES', 10485760);
      const validated = validateUploadedFile(file, maxBytes);
      storageKey = await this.storage.putObject(file.buffer, validated.extension, {
        prefix: `projects/${projectId}`,
        contentType: validated.verifiedMimeType,
      });
      mimeType = validated.verifiedMimeType;
      sizeBytes = BigInt(validated.sizeBytes);
    }

    const doc = await this.prisma.projectDocument.create({
      data: {
        projectId,
        title: dto.title.trim(),
        docType: dto.docType.trim().toUpperCase(),
        externalUrl: dto.externalUrl ?? null,
        storageKey,
        mimeType,
        sizeBytes,
        uploadedById: actor.employeeId,
      },
    });

    return {
      ...doc,
      sizeBytes: doc.sizeBytes !== null ? Number(doc.sizeBytes) : null,
    };
  }

  async getDocumentForDownload(auth: AuthContext, projectId: string, docId: string) {
    await this.assertProjectReadAccess(auth, projectId);
    const doc = await this.prisma.projectDocument.findFirst({
      where: { id: docId, projectId },
    });
    if (!doc || !doc.storageKey) {
      throw new NotFoundException('Stored project document not found.');
    }
    const buffer = await this.storage.getObject(doc.storageKey);
    return {
      title: doc.title.replace(/[^a-zA-Z0-9._-]/g, '_'),
      mimeType: doc.mimeType ?? 'application/octet-stream',
      buffer,
    };
  }

  async deleteDocument(actor: AuthContext, projectId: string, docId: string) {
    await this.assertProjectReadAccess(actor, projectId);
    const doc = await this.prisma.projectDocument.findFirst({
      where: { id: docId, projectId },
    });
    if (!doc) throw new NotFoundException('Project document not found.');

    await this.prisma.projectDocument.delete({ where: { id: doc.id } });
    if (doc.storageKey) {
      await this.storage.deleteObject(doc.storageKey);
    }

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'PROJECT_DOCUMENT_DELETED',
      entityType: 'ProjectDocument',
      entityId: doc.id,
      beforeState: { projectId, title: doc.title, docType: doc.docType },
    });

    return { deleted: true, id: doc.id };
  }
}
