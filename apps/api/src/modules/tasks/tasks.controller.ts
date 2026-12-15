import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@icms/shared';
import { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuthContext } from '../../common/types/auth-context';
import { MAX_MULTIPART_BUFFER_BYTES } from '../storage/file-validation.util';
import {
  AddCommentDto,
  AddDependencyDto,
  AssignTaskDto,
  CreateTaskDto,
  TaskQueryDto,
  UpdateTaskDto,
  UpdateTaskStatusDto,
} from './dto/tasks.dto';
import { TasksService } from './tasks.service';

@ApiTags('Tasks')
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.TASKS_READ)
  @ApiOperation({ summary: 'List tasks with project, assignee, status, and overdue filters' })
  listTasks(@CurrentUser() auth: AuthContext, @Query() query: TaskQueryDto) {
    return this.tasksService.listTasks(auth, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.TASKS_CREATE)
  @ApiOperation({ summary: 'Create task or subtask' })
  createTask(@CurrentUser() actor: AuthContext, @Body() dto: CreateTaskDto) {
    return this.tasksService.createTask(actor, dto);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.TASKS_READ)
  @ApiOperation({ summary: 'Get task details, subtasks, dependencies, comments, and history' })
  getTask(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.tasksService.getTaskById(auth, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.TASKS_UPDATE)
  @ApiOperation({ summary: 'Update task details' })
  updateTask(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.tasksService.updateTask(actor, id, dto);
  }

  @Patch(':id/status')
  @RequirePermissions(PERMISSIONS.TASKS_UPDATE_STATUS)
  @ApiOperation({ summary: 'Update task status and append immutable TaskStatusHistory' })
  updateStatus(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateTaskStatusDto,
  ) {
    return this.tasksService.updateStatus(actor, id, dto);
  }

  @Put(':id/assignees')
  @RequirePermissions(PERMISSIONS.TASKS_ASSIGN)
  @ApiOperation({ summary: 'Sync task assignees and notify newly assigned members' })
  syncAssignees(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: AssignTaskDto,
  ) {
    return this.tasksService.syncAssignees(actor, id, dto);
  }

  @Post(':id/dependencies')
  @RequirePermissions(PERMISSIONS.TASKS_UPDATE)
  @ApiOperation({ summary: 'Add blocking dependency (rejects circular DAG cycles)' })
  addDependency(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: AddDependencyDto,
  ) {
    return this.tasksService.addDependency(actor, id, dto);
  }

  @Delete(':id/dependencies/:dependsOnTaskId')
  @RequirePermissions(PERMISSIONS.TASKS_UPDATE)
  @ApiOperation({ summary: 'Remove task dependency' })
  removeDependency(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Param('dependsOnTaskId') dependsOnTaskId: string,
  ) {
    return this.tasksService.removeDependency(actor, id, dependsOnTaskId);
  }

  @Get(':id/comments')
  @RequirePermissions(PERMISSIONS.TASKS_READ)
  @ApiOperation({ summary: 'List task comments' })
  listComments(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.tasksService.listComments(auth, id);
  }

  @Post(':id/comments')
  @RequirePermissions(PERMISSIONS.TASKS_COMMENT)
  @ApiOperation({ summary: 'Add task comment' })
  addComment(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: AddCommentDto,
  ) {
    return this.tasksService.addComment(actor, id, dto.body);
  }

  @Post(':id/attachments')
  @RequirePermissions(PERMISSIONS.TASKS_UPDATE)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_MULTIPART_BUFFER_BYTES } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload task attachment' })
  uploadAttachment(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @UploadedFile()
    file?: { buffer: Buffer; originalname: string; mimetype?: string; size: number },
  ) {
    return this.tasksService.uploadAttachment(actor, id, file);
  }

  @Get(':id/attachments/:attachmentId/download')
  @RequirePermissions(PERMISSIONS.TASKS_READ)
  @ApiOperation({ summary: 'Download task attachment' })
  async downloadAttachment(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.tasksService.getAttachmentForDownload(auth, id, attachmentId);
    res.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.buffer);
  }

  @Delete(':id/attachments/:attachmentId')
  @RequirePermissions(PERMISSIONS.TASKS_UPDATE)
  @ApiOperation({ summary: 'Delete task attachment and stored object' })
  deleteAttachment(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.tasksService.deleteAttachment(actor, id, attachmentId);
  }
}
