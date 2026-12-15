import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@icms/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuthContext } from '../../common/types/auth-context';
import {
  CreateManualWorkLogDto,
  RequestTimesheetCorrectionDto,
  ResumeTimerDto,
  StartTimerDto,
  StopTimerDto,
  SubmitWeeklyTimesheetDto,
  UpdateWorkLogDto,
  WeeklyTimesheetQueryDto,
} from './dto/timesheets.dto';
import { TimesheetsService } from './timesheets.service';

@ApiTags('Timesheets & Timers')
@Controller()
export class TimesheetsController {
  constructor(private readonly timesheetsService: TimesheetsService) {}

  // Timers
  @Get('timers/active')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Get active server timer and serverNow timestamp' })
  getActiveTimer(@CurrentUser() auth: AuthContext) {
    return this.timesheetsService.getActiveTimer(auth);
  }

  @Post('timers/start')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Start server-authoritative timer (blocks concurrent timers)' })
  startTimer(@CurrentUser() auth: AuthContext, @Body() dto: StartTimerDto) {
    return this.timesheetsService.startTimer(auth, dto);
  }

  @Post('timers/pause')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Pause running timer and record exact TimeSession seconds' })
  pauseTimer(@CurrentUser() auth: AuthContext) {
    return this.timesheetsService.pauseTimer(auth);
  }

  @Post('timers/resume')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Resume paused/editable work log with a new TimeSession' })
  resumeTimer(@CurrentUser() auth: AuthContext, @Body() dto: ResumeTimerDto) {
    return this.timesheetsService.resumeTimer(auth, dto.workLogId);
  }

  @Post('timers/stop')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Stop active timer and mark work log COMPLETED' })
  stopTimer(@CurrentUser() auth: AuthContext, @Body() dto: StopTimerDto) {
    return this.timesheetsService.stopTimer(auth, dto.workLogId);
  }

  // Work Logs
  @Post('work-logs')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Create manual completed work log entry' })
  createManual(@CurrentUser() auth: AuthContext, @Body() dto: CreateManualWorkLogDto) {
    return this.timesheetsService.createManualWorkLog(auth, dto);
  }

  @Patch('work-logs/:id')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Update editable work log (blocked once submitted/locked)' })
  updateWorkLog(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateWorkLogDto,
  ) {
    return this.timesheetsService.updateWorkLog(auth, id, dto);
  }

  @Delete('work-logs/:id')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Delete editable work log' })
  deleteWorkLog(@CurrentUser() auth: AuthContext, @Param('id') id: string) {
    return this.timesheetsService.deleteWorkLog(auth, id);
  }

  // Weekly Timesheets
  @Get('timesheets/weekly')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Get weekly timesheet grid (Monday-Sunday IST)' })
  getWeekly(@CurrentUser() auth: AuthContext, @Query() query: WeeklyTimesheetQueryDto) {
    return this.timesheetsService.getWeeklyTimesheet(auth, query);
  }

  @Get('timesheets/team')
  @RequirePermissions(PERMISSIONS.TIMESHEETS_APPROVE)
  @ApiOperation({ summary: 'List team/organization weekly timesheet submissions' })
  listTeam(@CurrentUser() auth: AuthContext) {
    return this.timesheetsService.listTeamSubmissions(auth);
  }

  @Post('timesheets/submit')
  @RequirePermissions(PERMISSIONS.TIMESHEETS_SUBMIT)
  @ApiOperation({ summary: 'Submit weekly timesheet for approval' })
  submitWeekly(@CurrentUser() auth: AuthContext, @Body() dto: SubmitWeeklyTimesheetDto) {
    return this.timesheetsService.submitWeeklyTimesheet(auth, dto.weekStartDate);
  }

  @Post('timesheets/:submissionId/corrections')
  @RequirePermissions(PERMISSIONS.WORKLOGS_OWN)
  @ApiOperation({ summary: 'Submit correction request for locked/approved timesheet' })
  requestCorrection(
    @CurrentUser() auth: AuthContext,
    @Param('submissionId') submissionId: string,
    @Body() dto: RequestTimesheetCorrectionDto,
  ) {
    return this.timesheetsService.requestCorrection(auth, submissionId, dto);
  }
}
