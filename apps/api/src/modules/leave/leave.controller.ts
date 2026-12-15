import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@icms/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuthContext } from '../../common/types/auth-context';
import {
  CancelLeaveDto,
  CreateHolidayDto,
  CreateLeaveRequestDto,
  LeaveCalendarQueryDto,
} from './dto/leave.dto';
import { LeaveService } from './leave.service';

@ApiTags('Leave & Holidays')
@Controller()
export class LeaveController {
  constructor(private readonly leaveService: LeaveService) {}

  @Get('leave/types')
  @ApiOperation({ summary: 'List active leave categories' })
  listTypes() {
    return this.leaveService.listLeaveTypes();
  }

  @Get('leave/requests')
  @RequirePermissions(PERMISSIONS.LEAVE_OWN)
  @ApiOperation({ summary: 'List own or all leave requests (HR scoped)' })
  listRequests(@CurrentUser() auth: AuthContext) {
    return this.leaveService.listRequests(auth);
  }

  @Post('leave/requests')
  @RequirePermissions(PERMISSIONS.LEAVE_OWN)
  @ApiOperation({ summary: 'Submit leave request (routed to HR/Admin)' })
  createRequest(@CurrentUser() auth: AuthContext, @Body() dto: CreateLeaveRequestDto) {
    return this.leaveService.createRequest(auth, dto);
  }

  @Post('leave/requests/:id/cancel')
  @RequirePermissions(PERMISSIONS.LEAVE_OWN)
  @ApiOperation({ summary: 'Cancel pending leave or request cancellation of approved leave' })
  cancelRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Body() dto: CancelLeaveDto,
  ) {
    return this.leaveService.cancelRequest(auth, id, dto.reason);
  }

  @Get('leave/calendar')
  @RequirePermissions(PERMISSIONS.LEAVE_READ_CALENDAR)
  @ApiOperation({ summary: 'Get approved leave calendar (sanitized for non-HR users)' })
  getCalendar(@CurrentUser() auth: AuthContext, @Query() query: LeaveCalendarQueryDto) {
    return this.leaveService.getLeaveCalendar(auth, query);
  }

  @Get('holidays')
  @ApiOperation({ summary: 'List company holidays' })
  listHolidays() {
    return this.leaveService.listHolidays();
  }

  @Post('holidays')
  @RequirePermissions(PERMISSIONS.HR_MANAGE_HOLIDAYS)
  @ApiOperation({ summary: 'Add company holiday' })
  createHoliday(@Body() dto: CreateHolidayDto) {
    return this.leaveService.createHoliday(dto);
  }

  @Delete('holidays/:id')
  @RequirePermissions(PERMISSIONS.HR_MANAGE_HOLIDAYS)
  @ApiOperation({ summary: 'Delete company holiday' })
  deleteHoliday(@Param('id') id: string) {
    return this.leaveService.deleteHoliday(id);
  }
}
