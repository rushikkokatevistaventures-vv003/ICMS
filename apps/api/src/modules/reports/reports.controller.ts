import { Controller, Get, Param, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@icms/shared';
import { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuthContext } from '../../common/types/auth-context';
import { ReportFilterQueryDto } from './dto/reports.dto';
import { ReportsService } from './reports.service';

@ApiTags('Dashboards & Reports')
@Controller()
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('dashboards/summary')
  @ApiOperation({ summary: 'Get role-adaptive dashboard widgets for authenticated user' })
  getDashboardSummary(@CurrentUser() auth: AuthContext) {
    return this.reportsService.getDashboardSummary(auth);
  }

  @Get('reports/work-summary')
  @RequirePermissions(PERMISSIONS.REPORTS_READ_WORK)
  @ApiOperation({ summary: 'Employee, project, and client work hours summary' })
  workSummary(@CurrentUser() auth: AuthContext, @Query() query: ReportFilterQueryDto) {
    return this.reportsService.getWorkSummaryReport(auth, query);
  }

  @Get('reports/attendance')
  @RequirePermissions(PERMISSIONS.REPORTS_READ_ATTENDANCE)
  @ApiOperation({ summary: 'Organization attendance report (HR/Super Admin)' })
  attendance(@Query() query: ReportFilterQueryDto) {
    return this.reportsService.getAttendanceReport(query);
  }

  @Get('reports/leave')
  @RequirePermissions(PERMISSIONS.REPORTS_READ_LEAVE)
  @ApiOperation({ summary: 'Organization leave report (HR/Super Admin)' })
  leave(@Query() query: ReportFilterQueryDto) {
    return this.reportsService.getLeaveReport(query);
  }

  @Get('reports/projects-vs-actual')
  @RequirePermissions(PERMISSIONS.REPORTS_READ_PROJECTS)
  @ApiOperation({ summary: 'Estimated vs actual project hours, task completion, and workload' })
  projectsVsActual(@CurrentUser() auth: AuthContext, @Query() query: ReportFilterQueryDto) {
    return this.reportsService.getProjectsVsActualReport(auth, query);
  }

  @Get('reports/export/:type')
  @RequirePermissions(PERMISSIONS.REPORTS_EXPORT)
  @ApiOperation({ summary: 'Export scoped operational report as CSV' })
  async exportCsv(
    @CurrentUser() auth: AuthContext,
    @Param('type') type: string,
    @Query() query: ReportFilterQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { filename, csv } = await this.reportsService.exportCsv(auth, type, query);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(Buffer.from(csv, 'utf-8'));
  }
}
