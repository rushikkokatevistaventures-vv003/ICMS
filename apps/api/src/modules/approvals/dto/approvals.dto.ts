import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApprovalEntityType } from '@icms/shared';
import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';

export class ApprovalInboxQueryDto {
  @IsOptional()
  @IsEnum(ApprovalEntityType)
  entityType?: ApprovalEntityType;
}

export class ApproveRequestDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comment?: string;
}

export class RejectRequestDto {
  @ApiProperty({ description: 'Mandatory review comment explaining rejection' })
  @IsString()
  @MinLength(2, { message: 'A rejection comment is mandatory.' })
  comment!: string;
}
