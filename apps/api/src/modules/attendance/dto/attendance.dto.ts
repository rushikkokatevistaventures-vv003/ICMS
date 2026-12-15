import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

export class AttendanceRecordsQueryDto {
  @IsOptional()
  @IsUUID('4')
  employeeId?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  isIncomplete?: string;
}

export class RequestAttendanceCorrectionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckInAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckOutAt?: string;

  @ApiProperty({ description: 'Mandatory reason for attendance correction' })
  @IsString()
  @MinLength(4, { message: 'Correction reason is mandatory.' })
  reason!: string;
}
