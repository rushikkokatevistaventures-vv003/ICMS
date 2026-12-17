import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { OfficeHoursService } from './office-hours.service';

@Module({
  imports: [ApprovalsModule],
  controllers: [AttendanceController],
  providers: [AttendanceService, OfficeHoursService],
  exports: [AttendanceService, OfficeHoursService],
})
export class AttendanceModule {}
