import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@icms/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuthContext } from '../../common/types/auth-context';
import { ApprovalsService } from './approvals.service';
import { ApprovalInboxQueryDto, ApproveRequestDto, RejectRequestDto } from './dto/approvals.dto';

@ApiTags('Approvals')
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Get('inbox')
  @RequirePermissions(PERMISSIONS.APPROVALS_ACT)
  @ApiOperation({ summary: 'List pending approval items routed to current reviewer' })
  listInbox(@CurrentUser() auth: AuthContext, @Query() query: ApprovalInboxQueryDto) {
    return this.approvalsService.listInbox(auth, query);
  }

  @Get('history')
  @RequirePermissions(PERMISSIONS.APPROVALS_READ)
  @ApiOperation({ summary: 'List approval decision history' })
  listHistory(@CurrentUser() auth: AuthContext) {
    return this.approvalsService.listHistory(auth);
  }

  @Post(':id/approve')
  @RequirePermissions(PERMISSIONS.APPROVALS_ACT)
  @ApiOperation({ summary: 'Approve pending request (strictly blocks self-approval)' })
  approve(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Body() dto: ApproveRequestDto,
  ) {
    return this.approvalsService.approve(auth, id, dto.comment);
  }

  @Post(':id/reject')
  @RequirePermissions(PERMISSIONS.APPROVALS_ACT)
  @ApiOperation({ summary: 'Reject pending request with mandatory review comment' })
  reject(@CurrentUser() auth: AuthContext, @Param('id') id: string, @Body() dto: RejectRequestDto) {
    return this.approvalsService.reject(auth, id, dto.comment);
  }
}
