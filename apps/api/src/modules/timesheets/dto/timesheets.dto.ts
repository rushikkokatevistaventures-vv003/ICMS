import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class StartTimerDto {
  @ApiProperty()
  @IsUUID('4')
  projectId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  taskId?: string;

  @ApiProperty({ example: 'DEVELOPMENT' })
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  activityType!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  description!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isBillable?: boolean;
}

export class ResumeTimerDto {
  @ApiProperty()
  @IsUUID('4')
  workLogId!: string;
}

export class StopTimerDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  workLogId?: string;
}

export class CreateManualWorkLogDto {
  @ApiProperty()
  @IsUUID('4')
  projectId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  taskId?: string;

  @ApiProperty({ example: '2026-12-14' })
  @IsDateString()
  workDate!: string;

  @ApiProperty({ minimum: 1, maximum: 86400 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(86400)
  durationSeconds!: number;

  @ApiProperty({ example: 'DEVELOPMENT' })
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  activityType!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  description!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isBillable?: boolean;
}

export class UpdateWorkLogDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  activityType?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  description?: string;

  @IsOptional()
  @IsString()
  comments?: string | null;

  @IsOptional()
  @IsBoolean()
  isBillable?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(86400)
  durationSeconds?: number;
}

export class WeeklyTimesheetQueryDto {
  @IsOptional()
  @IsDateString()
  weekStartDate?: string;

  @IsOptional()
  @IsUUID('4')
  employeeId?: string;
}

export class SubmitWeeklyTimesheetDto {
  @ApiPropertyOptional({ example: '2026-12-14' })
  @IsOptional()
  @IsDateString()
  weekStartDate?: string;
}

export class RequestTimesheetCorrectionDto {
  @ApiProperty()
  @IsUUID('4')
  workLogId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(86400)
  proposedTotalSeconds?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  proposedDescription?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  proposedIsBillable?: boolean;

  @ApiProperty()
  @IsString()
  @MinLength(4, { message: 'Correction reason is mandatory.' })
  reason!: string;
}
