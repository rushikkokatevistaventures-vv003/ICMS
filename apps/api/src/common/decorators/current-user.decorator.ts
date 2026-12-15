import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { AuthContext, AuthenticatedRequest } from '../types/auth-context';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthContext => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.auth) {
      throw new UnauthorizedException('Authentication context missing');
    }
    return req.auth;
  },
);
