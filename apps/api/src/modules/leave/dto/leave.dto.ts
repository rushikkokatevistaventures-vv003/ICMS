import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LeaveDurationType } from '@icms/shared';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';

export class CreateLeaveRequestDto {
  @ApiProperty()
  @IsUUID('4')
  leaveTypeId!: string;

  @ApiProperty({ example: '2026-12-18' })
  @IsDateString()
  startDate!: string;

  @ApiProperty({ example: '2026-12-18' })
  @IsDateString()
  endDate!: string;

  @ApiPropertyOptional({ enum: LeaveDurationType, default: LeaveDurationType.FULL_DAY })
  @IsOptional()
  @IsEnum(LeaveDurationType)
  durationType?: LeaveDurationType;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class CancelLeaveDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class LeaveCalendarQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class CreateHolidayDto {
  @ApiProperty({ example: '2026-12-25' })
  @IsDateString()
  holidayDate!: string;

  @ApiProperty({ example: 'Christmas Day' })
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isOptional?: boolean;
}
