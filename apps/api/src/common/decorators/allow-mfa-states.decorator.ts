import { SetMetadata } from '@nestjs/common';
import { SessionAuthState } from '@icms/shared';

export const ALLOWED_MFA_STATES_KEY = 'allowedMfaStates';
export const AllowMfaStates = (...states: SessionAuthState[]) =>
  SetMetadata(ALLOWED_MFA_STATES_KEY, states);
