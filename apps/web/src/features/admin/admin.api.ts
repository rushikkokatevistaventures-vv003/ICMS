import { MfaEnforcementMode, MfaPolicyConfig, RoleCode, UserStatus } from '@icms/shared';
import { apiFetch } from '@/lib/api-client';

export interface AdminUserItem {
  id: string;
  email: string;
  status: UserStatus;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  mfaEnabled: boolean;
  employee: { id: string; employeeCode: string; fullName: string } | null;
  roles: Array<{ id: string; code: RoleCode; name: string }>;
}

export interface RoleItem {
  id: string;
  code: RoleCode;
  name: string;
  description: string | null;
  permissions: Array<{ id: string; key: string; module: string }>;
}

export interface AuditLogItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  ipAddress: string | null;
  createdAt: string;
  actorUser: { id: string; email: string } | null;
}

export interface MfaPolicyState extends MfaPolicyConfig {
  source: 'COMPANY_SETTING' | 'ENVIRONMENT_DEFAULT';
  environmentDefault: MfaPolicyConfig;
  nodeEnv: string;
}

export interface CreateUserResponse {
  id: string;
  email: string;
  status: UserStatus;
  mustChangePassword: boolean;
  createdAt: string;
  linkedEmployee: {
    id: string;
    employeeCode: string;
    fullName: string;
    workEmail: string;
  } | null;
  linkOutcome: 'LINKED' | 'NO_MATCH' | 'SKIPPED_AMBIGUOUS' | 'SKIPPED_ALREADY_LINKED';
}

export const adminApi = {
  getMfaPolicy: () => apiFetch<MfaPolicyState>('/admin/settings/mfa-policy'),
  updateMfaPolicy: (payload: { mode: MfaEnforcementMode; mandatoryRoles: RoleCode[] }) =>
    apiFetch<MfaPolicyState>('/admin/settings/mfa-policy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  listUsers: () => apiFetch<AdminUserItem[]>('/admin/users'),
  listRoles: () => apiFetch<RoleItem[]>('/admin/roles'),
  createUser: (payload: {
    email: string;
    temporaryPassword: string;
    roleIds: string[];
    employeeId?: string;
  }) =>
    apiFetch<CreateUserResponse>('/admin/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (id: string, payload: { email: string }) =>
    apiFetch(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  updateUserRoles: (id: string, roleIds: string[]) =>
    apiFetch(`/admin/users/${id}/roles`, { method: 'PUT', body: JSON.stringify({ roleIds }) }),
  deleteUser: (id: string) => apiFetch(`/admin/users/${id}`, { method: 'DELETE' }),
  updateUserStatus: (id: string, status: UserStatus) =>
    apiFetch(`/admin/users/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  revokeUserSessions: (id: string) => apiFetch(`/admin/users/${id}/sessions`, { method: 'DELETE' }),
  resetUserMfa: (id: string) =>
    apiFetch<{
      userId: string;
      reset: boolean;
      revokedSessions: number;
      mfaSetupRequiredOnNextLogin: boolean;
    }>(`/admin/users/${id}/mfa/reset`, { method: 'POST' }),
  listAuditLogs: () => apiFetch<AuditLogItem[]>('/admin/audit-logs?limit=20'),
};
