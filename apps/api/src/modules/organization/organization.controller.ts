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
  CreateContractDto,
  CreateDepartmentDto,
  CreateDesignationDto,
  CreateEmployeeDto,
  EmployeeLinkPreviewQueryDto,
  EmployeeQueryDto,
  UpdateDepartmentDto,
  UpdateDesignationDto,
  UpdateEmployeeDto,
  UploadDocumentDto,
} from './dto/organization.dto';
import { OrganizationService } from './organization.service';

@ApiTags('Organization')
@Controller()
export class OrganizationController {
  constructor(private readonly orgService: OrganizationService) {}

  // Departments
  @Get('departments')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  @ApiOperation({ summary: 'List departments' })
  listDepartments() {
    return this.orgService.listDepartments();
  }

  @Post('departments')
  @RequirePermissions(PERMISSIONS.ORG_MANAGE)
  @ApiOperation({ summary: 'Create department' })
  createDepartment(@CurrentUser() actor: AuthContext, @Body() dto: CreateDepartmentDto) {
    return this.orgService.createDepartment(actor, dto);
  }

  @Patch('departments/:id')
  @RequirePermissions(PERMISSIONS.ORG_MANAGE)
  @ApiOperation({ summary: 'Update or deactivate department' })
  updateDepartment(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateDepartmentDto,
  ) {
    return this.orgService.updateDepartment(actor, id, dto);
  }

  @Delete('departments/:id')
  @RequirePermissions(PERMISSIONS.ORG_DELETE)
  @ApiOperation({
    summary:
      'Controlled deletion of empty departments without employee references (prefers deactivation)',
  })
  deleteDepartment(@CurrentUser() actor: AuthContext, @Param('id') id: string) {
    return this.orgService.deleteDepartment(actor, id);
  }

  // Designations
  @Get('designations')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  @ApiOperation({ summary: 'List designations' })
  listDesignations() {
    return this.orgService.listDesignations();
  }

  @Post('designations')
  @RequirePermissions(PERMISSIONS.ORG_MANAGE)
  @ApiOperation({ summary: 'Create designation' })
  createDesignation(@CurrentUser() actor: AuthContext, @Body() dto: CreateDesignationDto) {
    return this.orgService.createDesignation(actor, dto);
  }

  @Patch('designations/:id')
  @RequirePermissions(PERMISSIONS.ORG_MANAGE)
  @ApiOperation({ summary: 'Update designation' })
  updateDesignation(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateDesignationDto,
  ) {
    return this.orgService.updateDesignation(actor, id, dto);
  }

  // Employees
  @Get('employees')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ_DIRECTORY)
  @ApiOperation({ summary: 'List employee directory (scoped by RBAC privacy policy)' })
  listEmployees(@CurrentUser() auth: AuthContext, @Query() query: EmployeeQueryDto) {
    return this.orgService.listEmployees(auth, query);
  }

  @Post('employees')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_CREATE)
  @ApiOperation({ summary: 'Create employee profile (FULL_TIME, INTERN, or FREELANCER)' })
  createEmployee(@CurrentUser() actor: AuthContext, @Body() dto: CreateEmployeeDto) {
    return this.orgService.createEmployee(actor, dto);
  }

  @Get('employees/link-preview')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_CREATE)
  @ApiOperation({
    summary: 'Preview whether a User Account will auto-link to a work email on employee creation',
  })
  previewEmployeeUserLink(@Query() query: EmployeeLinkPreviewQueryDto) {
    return this.orgService.previewUserLinkByWorkEmail(query.workEmail);
  }

  @Get('employees/:id')
  @ApiOperation({ summary: 'View employee profile (owner, directory-authorized, or HR)' })
  getEmployee(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.orgService.getEmployeeById(auth, id);
  }

  @Patch('employees/:id')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_UPDATE)
  @ApiOperation({ summary: 'Update or deactivate employee profile' })
  updateEmployee(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.orgService.updateEmployee(actor, id, dto);
  }

  @Delete('employees/:id')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_DELETE)
  @ApiOperation({
    summary:
      'Controlled deletion of unlinked employees without operational history (prefers deactivation)',
  })
  deleteEmployee(@CurrentUser() actor: AuthContext, @Param('id') id: string) {
    return this.orgService.deleteEmployee(actor, id);
  }

  // Contracts
  @Get('employees/:id/contracts')
  @ApiOperation({ summary: 'List employee contracts (owner or HR/Admin only)' })
  listContracts(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.orgService.listContracts(auth, id);
  }

  @Post('employees/:id/contracts')
  @RequirePermissions(PERMISSIONS.CONTRACTS_MANAGE)
  @ApiOperation({ summary: 'Create/renew employment contract' })
  createContract(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: CreateContractDto,
  ) {
    return this.orgService.createContract(actor, id, dto);
  }

  // Documents
  @Get('employees/:id/documents')
  @ApiOperation({ summary: 'List employee documents (owner or HR/Admin only)' })
  listDocuments(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.orgService.listDocuments(auth, id);
  }

  @Post('employees/:id/documents')
  @RequirePermissions(PERMISSIONS.EMPLOYEE_DOCS_MANAGE)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_MULTIPART_BUFFER_BYTES } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload employment document (PDF/PNG/JPEG/WEBP)' })
  uploadDocument(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UploadDocumentDto,
    @UploadedFile()
    file?: { buffer: Buffer; originalname: string; mimetype?: string; size: number },
  ) {
    return this.orgService.uploadDocument(actor, id, dto.category, file);
  }

  @Get('employees/:id/documents/:docId/download')
  @ApiOperation({ summary: 'Authorized download of employee document (owner or HR/Admin only)' })
  async downloadDocument(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.orgService.getDocumentForDownload(auth, id, docId);
    res.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.buffer);
  }

  @Delete('employees/:id/documents/:docId')
  @RequirePermissions(PERMISSIONS.EMPLOYEE_DOCS_MANAGE)
  @ApiOperation({ summary: 'Delete employee document and underlying stored object' })
  deleteDocument(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Param('docId') docId: string,
  ) {
    return this.orgService.deleteDocument(actor, id, docId);
  }
}
