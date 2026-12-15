import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PERMISSIONS, RoleCode, TaskPriority, TaskStatus, toIstDateString } from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ProjectsService } from '../projects/projects.service';
import { validateUploadedFile } from '../storage/file-validation.util';
import { StorageService } from '../storage/storage.service';
import { wouldCreateCycle } from './dag.util';
import {
  AddDependencyDto,
  AssignTaskDto,
  CreateTaskDto,
  TaskQueryDto,
  UpdateTaskDto,
  UpdateTaskStatusDto,
} from './dto/tasks.dto';

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  private assertEmployeeActor(actor: AuthContext): string {
    if (!actor.employeeId) {
      throw new BadRequestException({
        code: 'EMPLOYEE_LINK_REQUIRED',
        message: 'Linked employee record is required for task actions.',
      });
    }
    return actor.employeeId;
  }

  private async notifyAssignees(
    employeeIds: string[],
    taskCode: string,
    title: string,
    taskId: string,
  ): Promise<void> {
    if (employeeIds.length === 0) return;
    const employees = await this.prisma.employee.findMany({
      where: { id: { in: employeeIds }, userId: { not: null } },
      select: { userId: true },
    });
    for (const emp of employees) {
      if (!emp.userId) continue;
      await this.notifications.createNotification({
        recipientUserId: emp.userId,
        type: 'TASK_ASSIGNED',
        title: `Assigned to ${taskCode}`,
        message: `You were assigned to task: ${title}`,
        linkPath: `/tasks/${taskId}`,
      });
    }
  }

  async listTasks(auth: AuthContext, query: TaskQueryDto) {
    if (query.projectId) {
      await this.projectsService.assertProjectReadAccess(auth, query.projectId);
    }

    const canReadAllProjects = auth.permissions.includes(PERMISSIONS.PROJECTS_READ_ALL);
    const projectScope: Prisma.ProjectWhereInput = canReadAllProjects
      ? {}
      : auth.employeeId
        ? {
            OR: [
              { projectManagerId: auth.employeeId },
              { members: { some: { employeeId: auth.employeeId, isActive: true } } },
            ],
          }
        : { id: '00000000-0000-0000-0000-000000000000' };

    const assigneeFilter =
      query.assigneeId === 'me'
        ? (auth.employeeId ?? '00000000-0000-0000-0000-000000000000')
        : query.assigneeId;

    const todayIst = new Date(toIstDateString(new Date()));

    const where: Prisma.TaskWhereInput = {
      project: projectScope,
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(assigneeFilter ? { assignments: { some: { employeeId: assigneeFilter } } } : {}),
      ...(query.overdue === 'true'
        ? {
            dueDate: { lt: todayIst },
            status: { notIn: [TaskStatus.DONE, TaskStatus.CANCELLED] },
          }
        : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { taskCode: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.task.findMany({
        where,
        orderBy: [{ boardPosition: 'asc' }, { updatedAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          project: { select: { id: true, projectCode: true, name: true } },
          milestone: { select: { id: true, title: true } },
          assignments: {
            include: {
              employee: { select: { id: true, employeeCode: true, fullName: true } },
            },
          },
          _count: {
            select: { subtasks: true, comments: true, dependencies: true },
          },
        },
      }),
      this.prisma.task.count({ where }),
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

  async createTask(actor: AuthContext, dto: CreateTaskDto) {
    const actorEmpId = this.assertEmployeeActor(actor);
    await this.projectsService.assertProjectManageAccess(actor, dto.projectId);

    const taskCode = dto.taskCode.trim().toUpperCase();
    const dup = await this.prisma.task.findUnique({ where: { taskCode } });
    if (dup) {
      throw new ConflictException({
        code: 'TASK_CODE_EXISTS',
        message: 'Task code already exists.',
      });
    }

    if (dto.parentTaskId) {
      const parent = await this.prisma.task.findFirst({
        where: { id: dto.parentTaskId, projectId: dto.projectId },
      });
      if (!parent) {
        throw new BadRequestException('Parent task must belong to the same project.');
      }
    }

    if (dto.milestoneId) {
      const ms = await this.prisma.milestone.findFirst({
        where: { id: dto.milestoneId, projectId: dto.projectId },
      });
      if (!ms) {
        throw new BadRequestException('Milestone must belong to the same project.');
      }
    }

    const initialStatus = dto.status ?? TaskStatus.TODO;
    const assigneeIds = Array.from(new Set(dto.assigneeIds ?? []));

    const task = await this.prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          taskCode,
          projectId: dto.projectId,
          milestoneId: dto.milestoneId ?? null,
          parentTaskId: dto.parentTaskId ?? null,
          title: dto.title.trim(),
          description: dto.description ?? null,
          priority: dto.priority ?? TaskPriority.MEDIUM,
          status: initialStatus,
          startDate: dto.startDate ? new Date(dto.startDate) : null,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
          estimatedHours: dto.estimatedHours ?? null,
          createdById: actorEmpId,
          completedAt: initialStatus === TaskStatus.DONE ? new Date() : null,
        },
      });

      await tx.taskStatusHistory.create({
        data: {
          taskId: created.id,
          fromStatus: null,
          toStatus: initialStatus,
          changedById: actorEmpId,
          comment: 'Task created',
        },
      });

      if (assigneeIds.length > 0) {
        await tx.taskAssignment.createMany({
          data: assigneeIds.map((employeeId) => ({
            taskId: created.id,
            employeeId,
            assignedById: actorEmpId,
          })),
        });
      }

      return created;
    });

    await this.notifyAssignees(assigneeIds, task.taskCode, task.title, task.id);

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'TASK_CREATED',
      entityType: 'Task',
      entityId: task.id,
      afterState: { taskCode: task.taskCode, projectId: task.projectId },
    });

    return task;
  }

  async getTaskById(auth: AuthContext, id: string) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: {
        project: { select: { id: true, projectCode: true, name: true, projectManagerId: true } },
        milestone: { select: { id: true, title: true } },
        parentTask: { select: { id: true, taskCode: true, title: true } },
        subtasks: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, taskCode: true, title: true, status: true, priority: true },
        },
        assignments: {
          include: {
            employee: { select: { id: true, employeeCode: true, fullName: true } },
          },
        },
        dependencies: {
          include: {
            dependsOnTask: { select: { id: true, taskCode: true, title: true, status: true } },
          },
        },
        dependents: {
          include: {
            task: { select: { id: true, taskCode: true, title: true, status: true } },
          },
        },
        comments: {
          orderBy: { createdAt: 'asc' },
          include: { author: { select: { id: true, employeeCode: true, fullName: true } } },
        },
        attachments: {
          orderBy: { createdAt: 'desc' },
          include: { uploadedBy: { select: { id: true, fullName: true } } },
        },
        statusHistory: {
          orderBy: { changedAt: 'asc' },
          include: { changedBy: { select: { id: true, employeeCode: true, fullName: true } } },
        },
      },
    });

    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectReadAccess(auth, task.projectId);

    return {
      ...task,
      attachments: task.attachments.map((a) => ({ ...a, sizeBytes: Number(a.sizeBytes) })),
    };
  }

  async updateTask(actor: AuthContext, id: string, dto: UpdateTaskDto) {
    const task = await this.prisma.task.findUnique({ where: { id } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectManageAccess(actor, task.projectId);

    return this.prisma.task.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.milestoneId !== undefined ? { milestoneId: dto.milestoneId } : {}),
        ...(dto.startDate !== undefined
          ? { startDate: dto.startDate ? new Date(dto.startDate) : null }
          : {}),
        ...(dto.dueDate !== undefined
          ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null }
          : {}),
        ...(dto.estimatedHours !== undefined ? { estimatedHours: dto.estimatedHours } : {}),
      },
    });
  }

  async updateStatus(actor: AuthContext, id: string, dto: UpdateTaskStatusDto) {
    const actorEmpId = this.assertEmployeeActor(actor);

    const task = await this.prisma.task.findUnique({
      where: { id },
      include: {
        project: { select: { projectManagerId: true } },
        assignments: { select: { employeeId: true } },
        dependencies: {
          include: {
            dependsOnTask: { select: { id: true, taskCode: true, status: true } },
          },
        },
      },
    });
    if (!task) throw new NotFoundException('Task not found.');

    await this.projectsService.assertProjectReadAccess(actor, task.projectId);

    const isSuperAdmin = actor.roles.includes(RoleCode.SUPER_ADMIN);
    const isPm = task.project.projectManagerId === actorEmpId;
    const isAssignee = task.assignments.some((a) => a.employeeId === actorEmpId);

    if (!isSuperAdmin && !isPm && !isAssignee) {
      throw new ForbiddenException({
        code: 'TASK_STATUS_FORBIDDEN',
        message: 'Only assigned members, the Project Manager, or Super Admin can update status.',
      });
    }

    if (dto.status === TaskStatus.IN_PROGRESS || dto.status === TaskStatus.DONE) {
      const unmet = task.dependencies.filter((d) => d.dependsOnTask.status !== TaskStatus.DONE);
      if (unmet.length > 0) {
        const canOverride =
          (isSuperAdmin || isPm) && dto.forceOverride && Boolean(dto.comment?.trim());
        if (!canOverride) {
          throw new BadRequestException({
            code: 'TASK_BLOCKED_BY_DEPENDENCY',
            message: `Blocked by unfinished dependencies: ${unmet
              .map((u) => u.dependsOnTask.taskCode)
              .join(', ')}`,
          });
        }
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextTask = await tx.task.update({
        where: { id },
        data: {
          status: dto.status,
          ...(dto.boardPosition !== undefined ? { boardPosition: dto.boardPosition } : {}),
          completedAt: dto.status === TaskStatus.DONE ? new Date() : null,
        },
      });

      if (task.status !== dto.status) {
        await tx.taskStatusHistory.create({
          data: {
            taskId: id,
            fromStatus: task.status,
            toStatus: dto.status,
            changedById: actorEmpId,
            comment: dto.comment?.trim() ?? null,
          },
        });
      }

      return nextTask;
    });

    return updated;
  }

  async syncAssignees(actor: AuthContext, id: string, dto: AssignTaskDto) {
    const actorEmpId = this.assertEmployeeActor(actor);
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: { assignments: { select: { employeeId: true } } },
    });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectManageAccess(actor, task.projectId);

    const uniqueIds = Array.from(new Set(dto.employeeIds));
    const existingIds = new Set(task.assignments.map((a) => a.employeeId));
    const newlyAdded = uniqueIds.filter((eid) => !existingIds.has(eid));

    await this.prisma.$transaction([
      this.prisma.taskAssignment.deleteMany({ where: { taskId: id } }),
      ...(uniqueIds.length > 0
        ? [
            this.prisma.taskAssignment.createMany({
              data: uniqueIds.map((employeeId) => ({
                taskId: id,
                employeeId,
                assignedById: actorEmpId,
              })),
            }),
          ]
        : []),
    ]);

    await this.notifyAssignees(newlyAdded, task.taskCode, task.title, task.id);

    return { taskId: id, assigneeIds: uniqueIds };
  }

  async addDependency(actor: AuthContext, taskId: string, dto: AddDependencyDto) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectManageAccess(actor, task.projectId);

    const blocker = await this.prisma.task.findFirst({
      where: { id: dto.dependsOnTaskId, projectId: task.projectId },
    });
    if (!blocker) {
      throw new BadRequestException('Blocking task must belong to the same project.');
    }

    const existingEdges = await this.prisma.taskDependency.findMany({
      where: { task: { projectId: task.projectId } },
      select: { taskId: true, dependsOnTaskId: true },
    });

    if (wouldCreateCycle(taskId, dto.dependsOnTaskId, existingEdges)) {
      throw new BadRequestException({
        code: 'CIRCULAR_TASK_DEPENDENCY',
        message: 'Adding this dependency creates a circular dependency loop.',
      });
    }

    return this.prisma.taskDependency.upsert({
      where: { taskId_dependsOnTaskId: { taskId, dependsOnTaskId: dto.dependsOnTaskId } },
      update: {},
      create: { taskId, dependsOnTaskId: dto.dependsOnTaskId, dependencyType: 'BLOCKS' },
    });
  }

  async removeDependency(actor: AuthContext, taskId: string, dependsOnTaskId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectManageAccess(actor, task.projectId);

    await this.prisma.taskDependency.deleteMany({
      where: { taskId, dependsOnTaskId },
    });
    return { removed: true };
  }

  async listComments(auth: AuthContext, taskId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectReadAccess(auth, task.projectId);

    return this.prisma.taskComment.findMany({
      where: { taskId },
      orderBy: { createdAt: 'asc' },
      include: { author: { select: { id: true, employeeCode: true, fullName: true } } },
    });
  }

  async addComment(actor: AuthContext, taskId: string, body: string) {
    const actorEmpId = this.assertEmployeeActor(actor);
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectReadAccess(actor, task.projectId);

    return this.prisma.taskComment.create({
      data: {
        taskId,
        authorId: actorEmpId,
        body: body.trim(),
      },
      include: { author: { select: { id: true, employeeCode: true, fullName: true } } },
    });
  }

  async uploadAttachment(
    actor: AuthContext,
    taskId: string,
    file: { buffer: Buffer; originalname: string; size: number } | undefined,
  ) {
    const actorEmpId = this.assertEmployeeActor(actor);
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectReadAccess(actor, task.projectId);

    const maxBytes = this.config.get<number>('MAX_UPLOAD_BYTES', 10485760);
    const validated = validateUploadedFile(file, maxBytes);
    const storageKey = await this.storage.putObject(file!.buffer, validated.extension, {
      prefix: `tasks/${taskId}`,
      contentType: validated.verifiedMimeType,
    });

    const attachment = await this.prisma.taskAttachment.create({
      data: {
        taskId,
        fileName: validated.safeName,
        mimeType: validated.verifiedMimeType,
        sizeBytes: BigInt(validated.sizeBytes),
        storageKey,
        uploadedById: actorEmpId,
      },
    });

    return { ...attachment, sizeBytes: Number(attachment.sizeBytes) };
  }

  async getAttachmentForDownload(auth: AuthContext, taskId: string, attachmentId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectReadAccess(auth, task.projectId);

    const att = await this.prisma.taskAttachment.findFirst({
      where: { id: attachmentId, taskId },
    });
    if (!att) throw new NotFoundException('Task attachment not found.');

    const buffer = await this.storage.getObject(att.storageKey);
    return { fileName: att.fileName, mimeType: att.mimeType, buffer };
  }

  async deleteAttachment(actor: AuthContext, taskId: string, attachmentId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectReadAccess(actor, task.projectId);

    const att = await this.prisma.taskAttachment.findFirst({
      where: { id: attachmentId, taskId },
    });
    if (!att) throw new NotFoundException('Task attachment not found.');

    await this.prisma.taskAttachment.delete({ where: { id: att.id } });
    await this.storage.deleteObject(att.storageKey);

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'TASK_ATTACHMENT_DELETED',
      entityType: 'TaskAttachment',
      entityId: att.id,
      beforeState: { taskId, fileName: att.fileName },
    });

    return { deleted: true, id: att.id };
  }
}
