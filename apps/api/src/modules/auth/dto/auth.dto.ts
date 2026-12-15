import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Matches, MinLength } from 'class-validator';

const stripAllWhitespace = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/\s+/g, '') : value;

const stripToOptional = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const cleaned = value.replace(/\s+/g, '');
  return cleaned.length > 0 ? cleaned : undefined;
};

const trimToOptional = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

export class LoginDto {
  @ApiProperty({ example: 'user@company.local' })
  @IsEmail()
  email!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  password!: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  currentPassword!: string;

  @ApiProperty({ minLength: 12 })
  @IsString()
  @MinLength(12, { message: 'Password must be at least 12 characters long.' })
  newPassword!: string;
}

export class ForgotPasswordDto {
  @ApiProperty()
  @IsEmail()
  email!: string;
}

export class ResetPasswordDto {
  @ApiProperty()
  @IsString()
  @MinLength(16)
  token!: string;

  @ApiProperty({ minLength: 12 })
  @IsString()
  @MinLength(12, { message: 'Password must be at least 12 characters long.' })
  newPassword!: string;
}

export class MfaCodeDto {
  @ApiProperty({ example: '123456' })
  @Transform(stripAllWhitespace)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'TOTP code must be 6 digits.' })
  code!: string;
}

export class MfaVerifyDto {
  @ApiPropertyOptional({ example: '123456' })
  @IsOptional()
  @Transform(stripToOptional)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'TOTP code must be 6 digits.' })
  code?: string;

  @ApiPropertyOptional({ example: 'ABCD-1234' })
  @IsOptional()
  @Transform(trimToOptional)
  @IsString()
  @MinLength(4)
  recoveryCode?: string;
}

export class DisableMfaDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  currentPassword!: string;

  @ApiProperty({ example: '123456' })
  @Transform(stripAllWhitespace)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'TOTP code must be 6 digits.' })
  code!: string;
}
