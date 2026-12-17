import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MinLength,
} from 'class-validator';

export class UpdateOfficeHoursDto {
  @ApiProperty({ example: '10:00' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, {
    message: 'officeStartTime must use 24-hour HH:mm format (e.g. 10:00).',
  })
  officeStartTime!: string;

  @ApiProperty({ example: '19:00' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, {
    message: 'officeEndTime must use 24-hour HH:mm format (e.g. 19:00).',
  })
  officeEndTime!: string;

  @ApiProperty({ example: 'Asia/Kolkata' })
  @IsString()
  @MinLength(2)
  timezone!: string;

  @ApiProperty({ example: false })
  @IsBoolean()
  enforceEarlyCheckInRestriction!: boolean;

  @ApiProperty({ example: true })
  @IsBoolean()
  officeEndNotificationsEnabled!: boolean;
}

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
