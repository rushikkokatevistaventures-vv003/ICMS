import { PermissionKey, RoleCode, SessionAuthState } from '@icms/shared';
import { Request } from 'express';

export interface AuthContext {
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

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}
