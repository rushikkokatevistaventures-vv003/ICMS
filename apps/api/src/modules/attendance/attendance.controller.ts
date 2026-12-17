import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@icms/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuthContext } from '../../common/types/auth-context';
import { AttendanceService } from './attendance.service';
import {
  AttendanceRecordsQueryDto,
  RequestAttendanceCorrectionDto,
  UpdateOfficeHoursDto,
} from './dto/attendance.dto';
import { OfficeHoursService } from './office-hours.service';

@ApiTags('Attendance')
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly officeHoursService: OfficeHoursService,
  ) {}

  @Get('office-hours')
  @ApiOperation({ summary: 'Get configured company office hours and timezone' })
  getOfficeHours() {
    return this.officeHoursService.getOfficeHours();
  }

  @Put('office-hours')
  @RequirePermissions(PERMISSIONS.OFFICE_HOURS_MANAGE)
  @ApiOperation({
    summary: 'Update company office hours, timezone, early check-in rule, and reminder toggle',
  })
  updateOfficeHours(@CurrentUser() actor: AuthContext, @Body() dto: UpdateOfficeHoursDto) {
    return this.officeHoursService.updateOfficeHours(actor.userId, dto);
  }

  @Get('today')
  @RequirePermissions(PERMISSIONS.ATTENDANCE_OWN)
  @ApiOperation({ summary: 'Get today IST attendance record, breaks, and server time' })
  getToday(@CurrentUser() auth: AuthContext) {
    return this.attendanceService.getToday(auth);
  }

  @Post('check-in')
  @RequirePermissions(PERMISSIONS.ATTENDANCE_OWN)
  @ApiOperation({ summary: 'Manual check-in (server UTC time)' })
  checkIn(@CurrentUser() auth: AuthContext) {
    return this.attendanceService.checkIn(auth);
  }

  @Post('break/start')
  @RequirePermissions(PERMISSIONS.ATTENDANCE_OWN)
  @ApiOperation({ summary: 'Start break session' })
  startBreak(@CurrentUser() auth: AuthContext) {
    return this.attendanceService.startBreak(auth);
  }

  @Post('break/end')
  @RequirePermissions(PERMISSIONS.ATTENDANCE_OWN)
  @ApiOperation({ summary: 'End active break session' })
  endBreak(@CurrentUser() auth: AuthContext) {
    return this.attendanceService.endBreak(auth);
  }

  @Post('check-out')
  @RequirePermissions(PERMISSIONS.ATTENDANCE_OWN)
  @ApiOperation({ summary: 'Manual check-out and duration calculation' })
  checkOut(@CurrentUser() auth: AuthContext) {
    return this.attendanceService.checkOut(auth);
  }

  @Get('records')
  @RequirePermissions(PERMISSIONS.ATTENDANCE_OWN)
  @ApiOperation({ summary: 'List own or organization attendance records (RBAC scoped)' })
  listRecords(@CurrentUser() auth: AuthContext, @Query() query: AttendanceRecordsQueryDto) {
    return this.attendanceService.listRecords(auth, query);
  }

  @Post('records/:id/corrections')
  @RequirePermissions(PERMISSIONS.ATTENDANCE_OWN)
  @ApiOperation({ summary: 'Submit attendance correction request preserving original timestamps' })
  requestCorrection(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Body() dto: RequestAttendanceCorrectionDto,
  ) {
    return this.attendanceService.requestCorrection(auth, id, dto);
  }
}
