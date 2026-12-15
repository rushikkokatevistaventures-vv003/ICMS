import { PermissionKey, RoleCode, SessionAuthState } from '@icms/shared';
import { apiFetch } from '@/lib/api-client';

export interface AuthUser {
  userId: string;
  sessionId: string;
  email: string;
  authState: SessionAuthState;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  mfaRequiredByRole: boolean;
  roles: RoleCode[];
  permissions: PermissionKey[];
  employeeId: string | null;
  employeeCode: string | null;
  fullName: string | null;
}

export interface LoginResponse {
  authState: SessionAuthState;
  mustChangePassword: boolean;
  mfaRequiredByRole: boolean;
}

export interface SessionInfo {
  id: string;
  authState: SessionAuthState;
  ipAddress: string | null;
  userAgent: string | null;
  lastActiveAt: string;
  expiresAt: string;
  createdAt: string;
  isCurrent: boolean;
}

export const authApi = {
  me: () => apiFetch<AuthUser>('/auth/me'),
  login: (payload: { email: string; password: string }) =>
    apiFetch<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => apiFetch<{ loggedOut: boolean }>('/auth/logout', { method: 'POST' }),
  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    apiFetch<{ changed: boolean }>('/auth/password/change', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  forgotPassword: (email: string) =>
    apiFetch<{ message: string }>('/auth/password/forgot', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: (payload: { token: string; newPassword: string }) =>
    apiFetch<{ reset: boolean }>('/auth/password/reset', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setupMfa: () =>
    apiFetch<{ otpauthUrl: string; qrCodeDataUrl: string; manualKey: string }>('/auth/mfa/setup', {
      method: 'POST',
    }),
  enableMfa: (code: string) =>
    apiFetch<{ recoveryCodes: string[] }>('/auth/mfa/enable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  verifyMfa: (payload: { code?: string; recoveryCode?: string }) =>
    apiFetch<{ verified: boolean; authState: SessionAuthState }>('/auth/mfa/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  disableMfa: (payload: { currentPassword: string; code: string }) =>
    apiFetch<{ disabled: boolean }>('/auth/mfa/disable', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listSessions: () => apiFetch<SessionInfo[]>('/auth/sessions'),
  revokeSession: (id: string) =>
    apiFetch<{ revoked: boolean }>(`/auth/sessions/${id}`, { method: 'DELETE' }),
};
