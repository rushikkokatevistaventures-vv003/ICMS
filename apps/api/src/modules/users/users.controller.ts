import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@icms/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuthContext } from '../../common/types/auth-context';
import {
  CreateUserDto,
  UpdateMfaPolicyDto,
  UpdateUserDto,
  UpdateUserRolesDto,
  UpdateUserStatusDto,
} from './dto/users.dto';
import { UsersService } from './users.service';

@ApiTags('Admin')
@Controller('admin')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('settings/mfa-policy')
  @RequirePermissions(PERMISSIONS.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Get active company-level and environment MFA enforcement policy' })
  getMfaPolicy() {
    return this.usersService.getMfaPolicy();
  }

  @Put('settings/mfa-policy')
  @RequirePermissions(PERMISSIONS.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Configure company-wide MFA enforcement policy' })
  updateMfaPolicy(@CurrentUser() actor: AuthContext, @Body() dto: UpdateMfaPolicyDto) {
    return this.usersService.updateMfaPolicy(actor, dto);
  }

  @Get('users')
  @RequirePermissions(PERMISSIONS.USERS_READ)
  @ApiOperation({ summary: 'List all local user accounts with roles and MFA status' })
  listUsers(@CurrentUser() actor: AuthContext) {
    return this.usersService.listUsers(actor);
  }

  @Post('users')
  @RequirePermissions(PERMISSIONS.USERS_CREATE)
  @ApiOperation({ summary: 'Provision a new local user account (admin-controlled)' })
  createUser(@CurrentUser() actor: AuthContext, @Body() dto: CreateUserDto) {
    return this.usersService.createUser(actor, dto);
  }

  @Patch('users/:id')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({ summary: 'Update permitted user account details (email)' })
  updateUser(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.usersService.updateUser(actor, id, dto);
  }

  @Delete('users/:id')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({
    summary:
      'Controlled deletion of unlinked user accounts without historical references (prefers disable)',
  })
  deleteUser(@CurrentUser() actor: AuthContext, @Param('id') id: string) {
    return this.usersService.deleteUser(actor, id);
  }

  @Patch('users/:id/status')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({ summary: 'Update user status (ACTIVE, LOCKED, DISABLED)' })
  updateStatus(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.usersService.updateStatus(actor, id, dto.status);
  }

  @Put('users/:id/roles')
  @RequirePermissions(PERMISSIONS.ROLES_ASSIGN)
  @ApiOperation({ summary: 'Assign RBAC roles to a user and revoke active sessions' })
  updateRoles(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateUserRolesDto,
  ) {
    return this.usersService.updateRoles(actor, id, dto.roleIds);
  }

  @Delete('users/:id/sessions')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({ summary: 'Force-revoke all active sessions for a user' })
  revokeSessions(@CurrentUser() actor: AuthContext, @Param('id') id: string) {
    return this.usersService.revokeAllSessions(actor, id);
  }

  @Post('users/:id/mfa/reset')
  @RequirePermissions(PERMISSIONS.SETTINGS_MANAGE)
  @ApiOperation({
    summary:
      'Reset user MFA enrollment, revoke sessions, and force clean re-enrollment on next login',
  })
  resetMfa(@CurrentUser() actor: AuthContext, @Param('id') id: string) {
    return this.usersService.resetUserMfa(actor, id);
  }

  @Get('roles')
  @RequirePermissions(PERMISSIONS.ROLES_READ)
  @ApiOperation({ summary: 'List RBAC roles and granted permissions' })
  listRoles() {
    return this.usersService.listRoles();
  }
}
