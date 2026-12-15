import { Body, Controller, Delete, Get, Param, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { SessionAuthState } from '@icms/shared';
import { Request, Response } from 'express';
import { AllowMfaStates } from '../../common/decorators/allow-mfa-states.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { AuthContext } from '../../common/types/auth-context';
import { AuthService, RequestMeta } from './auth.service';
import {
  ChangePasswordDto,
  DisableMfaDto,
  ForgotPasswordDto,
  LoginDto,
  MfaCodeDto,
  MfaVerifyDto,
  ResetPasswordDto,
} from './dto/auth.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService,
  ) {}

  private extractMeta(req: Request): RequestMeta {
    return {
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    };
  }

  private getCookieOptions(): {
    httpOnly: boolean;
    sameSite: 'lax' | 'strict' | 'none';
    secure: boolean;
    path: string;
  } {
    const isProd = this.config.get<string>('NODE_ENV') === 'production';
    const sameSite =
      this.config.get<'lax' | 'strict' | 'none' | undefined>('SESSION_COOKIE_SAME_SITE') ??
      (isProd ? 'none' : 'lax');
    const secure = isProd || sameSite === 'none';
    return {
      httpOnly: true,
      sameSite,
      secure,
      path: '/',
    };
  }

  private setSessionCookie(res: Response, rawToken: string, expiresAt: Date): void {
    const cookieName = this.config.get<string>('SESSION_COOKIE_NAME', 'icms_sid');
    res.cookie(cookieName, rawToken, {
      ...this.getCookieOptions(),
      expires: expiresAt,
    });
  }

  @Public()
  @Post('login')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Authenticate local account and establish server-side session' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto.email, dto.password, this.extractMeta(req));
    this.setSessionCookie(res, result.rawToken, result.expiresAt);
    return {
      authState: result.authState,
      mustChangePassword: result.mustChangePassword,
      mfaRequiredByRole: result.mfaRequiredByRole,
    };
  }

  @Post('logout')
  @AllowMfaStates(
    SessionAuthState.AUTHENTICATED,
    SessionAuthState.PARTIAL_MFA,
    SessionAuthState.MFA_SETUP_REQUIRED,
  )
  @ApiOperation({ summary: 'Revoke current session and clear cookie' })
  async logout(
    @CurrentUser() auth: AuthContext,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logout(auth, this.extractMeta(req));
    const cookieName = this.config.get<string>('SESSION_COOKIE_NAME', 'icms_sid');
    res.clearCookie(cookieName, this.getCookieOptions());
    return { loggedOut: true };
  }

  @Get('me')
  @AllowMfaStates(
    SessionAuthState.AUTHENTICATED,
    SessionAuthState.PARTIAL_MFA,
    SessionAuthState.MFA_SETUP_REQUIRED,
  )
  @ApiOperation({ summary: 'Get authenticated user context, roles, permissions, and MFA state' })
  me(@CurrentUser() auth: AuthContext) {
    return auth;
  }

  @Post('password/change')
  @ApiOperation({ summary: 'Change password for authenticated user' })
  async changePassword(
    @CurrentUser() auth: AuthContext,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    await this.authService.changePassword(
      auth,
      dto.currentPassword,
      dto.newPassword,
      this.extractMeta(req),
    );
    return { changed: true };
  }

  @Public()
  @Post('password/forgot')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Request single-use password reset link' })
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    await this.authService.forgotPassword(dto.email, this.extractMeta(req));
    return {
      message: 'If an active account exists for this email, reset instructions have been sent.',
    };
  }

  @Public()
  @Post('password/reset')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Complete password reset using single-use token' })
  async resetPassword(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    await this.authService.resetPassword(dto.token, dto.newPassword, this.extractMeta(req));
    return { reset: true };
  }

  @Post('mfa/setup')
  @AllowMfaStates(SessionAuthState.AUTHENTICATED, SessionAuthState.MFA_SETUP_REQUIRED)
  @ApiOperation({ summary: 'Generate TOTP MFA secret and QR enrollment URI' })
  async setupMfa(@CurrentUser() auth: AuthContext) {
    return this.authService.setupMfa(auth);
  }

  @Post('mfa/enable')
  @AllowMfaStates(SessionAuthState.AUTHENTICATED, SessionAuthState.MFA_SETUP_REQUIRED)
  @ApiOperation({ summary: 'Verify TOTP code, enable MFA, and issue one-time recovery codes' })
  async enableMfa(@CurrentUser() auth: AuthContext, @Body() dto: MfaCodeDto, @Req() req: Request) {
    return this.authService.enableMfa(auth, dto.code, this.extractMeta(req));
  }

  @Post('mfa/verify')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @AllowMfaStates(SessionAuthState.PARTIAL_MFA)
  @ApiOperation({ summary: 'Complete MFA challenge with TOTP or recovery code' })
  async verifyMfa(
    @CurrentUser() auth: AuthContext,
    @Body() dto: MfaVerifyDto,
    @Req() req: Request,
  ) {
    await this.authService.verifyMfa(auth, dto, this.extractMeta(req));
    return { verified: true, authState: SessionAuthState.AUTHENTICATED };
  }

  @Post('mfa/disable')
  @ApiOperation({
    summary: 'Disable optional MFA (blocked when mandatory under active MFA policy)',
  })
  async disableMfa(
    @CurrentUser() auth: AuthContext,
    @Body() dto: DisableMfaDto,
    @Req() req: Request,
  ) {
    await this.authService.disableMfa(auth, dto.currentPassword, dto.code, this.extractMeta(req));
    return { disabled: true };
  }

  @Get('sessions')
  @ApiOperation({ summary: 'List active sessions for current user' })
  async listSessions(@CurrentUser() auth: AuthContext) {
    return this.authService.listOwnSessions(auth);
  }

  @Delete('sessions/:id')
  @ApiOperation({ summary: 'Revoke a specific session owned by current user' })
  async revokeSession(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    await this.authService.revokeOwnSession(auth, id, this.extractMeta(req));
    return { revoked: true };
  }
}
