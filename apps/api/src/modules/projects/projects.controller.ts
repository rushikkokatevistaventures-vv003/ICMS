import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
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
import { ProjectsService } from './projects.service';

@ApiTags('Projects')
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PROJECTS_READ)
  @ApiOperation({ summary: 'List projects scoped by RBAC and team allocation' })
  listProjects(@CurrentUser() auth: AuthContext, @Query() query: ProjectQueryDto) {
    return this.projectsService.listProjects(auth, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.PROJECTS_CREATE)
  @ApiOperation({ summary: 'Create project and assign Project Manager' })
  createProject(@CurrentUser() actor: AuthContext, @Body() dto: CreateProjectDto) {
    return this.projectsService.createProject(actor, dto);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ)
  @ApiOperation({ summary: 'Get project overview, members, milestones, deliverables, and hours' })
  getProject(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.projectsService.getProjectById(auth, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.PROJECTS_UPDATE)
  @ApiOperation({ summary: 'Update project metadata or status' })
  updateProject(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.updateProject(actor, id, dto);
  }

  @Get(':id/members')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ)
  @ApiOperation({ summary: 'List project team allocations' })
  listMembers(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.projectsService.listMembers(auth, id);
  }

  @Post(':id/members')
  @RequirePermissions(PERMISSIONS.PROJECTS_MANAGE_MEMBERS)
  @ApiOperation({ summary: 'Allocate employee to project' })
  addMember(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: AddProjectMemberDto,
  ) {
    return this.projectsService.addMember(actor, id, dto);
  }

  @Delete(':id/members/:memberId')
  @RequirePermissions(PERMISSIONS.PROJECTS_MANAGE_MEMBERS)
  @ApiOperation({ summary: 'Soft-remove employee from project preserving history' })
  removeMember(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
  ) {
    return this.projectsService.removeMember(actor, id, memberId);
  }

  @Get(':id/milestones')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ)
  @ApiOperation({ summary: 'List project milestones' })
  listMilestones(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.projectsService.listMilestones(auth, id);
  }

  @Post(':id/milestones')
  @RequirePermissions(PERMISSIONS.PROJECTS_UPDATE)
  @ApiOperation({ summary: 'Create project milestone' })
  createMilestone(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: CreateMilestoneDto,
  ) {
    return this.projectsService.createMilestone(actor, id, dto);
  }

  @Patch(':id/milestones/:milestoneId')
  @RequirePermissions(PERMISSIONS.PROJECTS_UPDATE)
  @ApiOperation({ summary: 'Update project milestone' })
  updateMilestone(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Param('milestoneId') milestoneId: string,
    @Body() dto: UpdateMilestoneDto,
  ) {
    return this.projectsService.updateMilestone(actor, id, milestoneId, dto);
  }

  @Get(':id/deliverables')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ)
  @ApiOperation({ summary: 'List project deliverables' })
  listDeliverables(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.projectsService.listDeliverables(auth, id);
  }

  @Post(':id/deliverables')
  @RequirePermissions(PERMISSIONS.PROJECTS_UPDATE)
  @ApiOperation({ summary: 'Create project deliverable' })
  createDeliverable(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: CreateDeliverableDto,
  ) {
    return this.projectsService.createDeliverable(actor, id, dto);
  }

  @Patch(':id/deliverables/:deliverableId')
  @RequirePermissions(PERMISSIONS.PROJECTS_UPDATE)
  @ApiOperation({ summary: 'Update project deliverable' })
  updateDeliverable(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Param('deliverableId') deliverableId: string,
    @Body() dto: UpdateDeliverableDto,
  ) {
    return this.projectsService.updateDeliverable(actor, id, deliverableId, dto);
  }

  @Get(':id/documents')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ)
  @ApiOperation({ summary: 'List project documents and links' })
  listDocuments(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.projectsService.listDocuments(auth, id);
  }

  @Post(':id/documents')
  @RequirePermissions(PERMISSIONS.PROJECTS_UPDATE)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_MULTIPART_BUFFER_BYTES } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload project document or attach link' })
  addDocument(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: CreateProjectDocumentDto,
    @UploadedFile()
    file?: { buffer: Buffer; originalname: string; mimetype?: string; size: number },
  ) {
    return this.projectsService.addDocument(actor, id, dto, file);
  }

  @Get(':id/documents/:docId/download')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ)
  @ApiOperation({ summary: 'Download project document' })
  async downloadDocument(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.projectsService.getDocumentForDownload(auth, id, docId);
    res.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `attachment; filename="${file.title}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.buffer);
  }

  @Delete(':id/documents/:docId')
  @RequirePermissions(PERMISSIONS.PROJECTS_UPDATE)
  @ApiOperation({ summary: 'Delete project document and stored object' })
  deleteDocument(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Param('docId') docId: string,
  ) {
    return this.projectsService.deleteDocument(actor, id, docId);
  }
}
