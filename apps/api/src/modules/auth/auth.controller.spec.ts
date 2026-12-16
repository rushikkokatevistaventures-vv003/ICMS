import { ConfigService } from '@nestjs/config';
import { SessionAuthState } from '@icms/shared';
import { Request, Response } from 'express';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController Cookie Configuration', () => {
  const expiresAt = new Date('2026-12-21T00:00:00.000Z');

  const createController = (env: Record<string, string | undefined>) => {
    const authService = {
      login: jest.fn().mockResolvedValue({
        rawToken: 'raw-session-token-123',
        expiresAt,
        authState: SessionAuthState.AUTHENTICATED,
        mustChangePassword: false,
        mfaRequiredByRole: false,
      }),
      logout: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuthService;

    const config = {
      get: jest.fn((key: string, defaultValue?: unknown) => (key in env ? env[key] : defaultValue)),
    } as unknown as ConfigService;

    return { controller: new AuthController(authService, config), authService };
  };

  const mockReq = {
    ip: '203.0.113.10',
    get: jest.fn().mockReturnValue('Vitest-Agent'),
  } as unknown as Request;

  it('defaults production session cookies to HttpOnly, Secure, SameSite=Lax without Domain and clears with matching attributes', async () => {
    const { controller } = createController({
      NODE_ENV: 'production',
      SESSION_COOKIE_NAME: 'icms_sid',
    });

    const cookie = jest.fn();
    const clearCookie = jest.fn();
    const res = { cookie, clearCookie } as unknown as Response;

    await controller.login(
      { email: 'admin@company.com', password: 'StrongPassphrase!2026' },
      mockReq,
      res,
    );

    expect(cookie).toHaveBeenCalledTimes(1);
    const [loginName, loginToken, loginOptions] = cookie.mock.calls[0];
    expect(loginName).toBe('icms_sid');
    expect(loginToken).toBe('raw-session-token-123');
    expect(loginOptions).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/',
      expires: expiresAt,
    });
    expect(loginOptions.domain).toBeUndefined();

    await controller.logout(
      {
        userId: 'u1',
        sessionId: 's1',
        email: 'admin@company.com',
        authState: SessionAuthState.AUTHENTICATED,
        mustChangePassword: false,
        mfaEnabled: false,
        mfaRequiredByRole: false,
        roles: [],
        permissions: [],
        employeeId: null,
        employeeCode: null,
        fullName: null,
      },
      mockReq,
      res,
    );

    expect(clearCookie).toHaveBeenCalledTimes(1);
    const [clearName, clearOptions] = clearCookie.mock.calls[0];
    expect(clearName).toBe('icms_sid');
    expect(clearOptions).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/',
    });
    expect(clearOptions.domain).toBeUndefined();
  });

  it('preserves SameSite=Lax in non-production without requiring HTTPS', async () => {
    const { controller } = createController({
      NODE_ENV: 'development',
      SESSION_COOKIE_NAME: 'icms_sid',
    });

    const cookie = jest.fn();
    const res = { cookie } as unknown as Response;

    await controller.login(
      { email: 'admin@company.com', password: 'StrongPassphrase!2026' },
      mockReq,
      res,
    );

    const [, , options] = cookie.mock.calls[0];
    expect(options).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/',
      expires: expiresAt,
    });
  });
});
