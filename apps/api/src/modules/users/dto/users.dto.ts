import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MfaEnforcementMode, RoleCode, UserStatus } from '@icms/shared';
import {
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsUUID,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 12 })
  @MinLength(12, { message: 'Temporary password must be at least 12 characters.' })
  temporaryPassword!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  roleIds!: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  employeeId?: string;
}

export class UpdateUserDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;
}

export class UpdateUserStatusDto {
  @ApiProperty({ enum: UserStatus })
  @IsEnum(UserStatus)
  status!: UserStatus;
}

export class UpdateUserRolesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  roleIds!: string[];
}

export class UpdateMfaPolicyDto {
  @ApiProperty({ enum: ['OPTIONAL', 'ROLE_BASED', 'ALL_USERS'] })
  @IsIn(['OPTIONAL', 'ROLE_BASED', 'ALL_USERS'])
  mode!: MfaEnforcementMode;

  @ApiProperty({ enum: RoleCode, isArray: true })
  @IsArray()
  @IsEnum(RoleCode, { each: true })
  mandatoryRoles!: RoleCode[];
}
