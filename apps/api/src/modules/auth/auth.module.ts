import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { CryptoService } from './crypto.service';
import { MfaPolicyService } from './mfa-policy.service';

@Module({
  controllers: [AuthController],
  providers: [AuthService, CryptoService, MfaPolicyService],
  exports: [AuthService, CryptoService, MfaPolicyService],
})
export class AuthModule {}
